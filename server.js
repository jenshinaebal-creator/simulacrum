'use strict';

/**
 * Simulacrum — local-first roleplay server.
 *
 * Zero dependencies. Serves the frontend and proxies streaming chat requests
 * to any OpenAI-compatible endpoint. The API key lives server-side in
 * data/settings.json and is never sent back to the browser.
 */

const http = require('node:http');
const { createReadStream, createWriteStream } = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { TOOL_SPECS, SEARCH_SYSTEM_HINT, runTool } = require('./websearch');
const {
  DEFAULT_CHARACTER,
  DEFAULT_PROMPT_CONFIG,
  buildSystemPrompt,
  authorNote,
  postHistory,
  summaryUpTo,
  estimateTokens,
  summaryRequest,
  titleRequest,
  illustrationPrompt,
} = require('./roleplay');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const SIM_DIR = path.join(DATA_DIR, 'simulations');
const ATTACH_DIR = path.join(DATA_DIR, 'attachments');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const PORT = Number.parseInt(process.env.PORT ?? '6767', 10);
const HOST = process.env.HOST ?? '127.0.0.1';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 10 * 60 * 1000;

// Media uploads stream straight to disk; there is no byte cap and no
// per-message attachment cap.
const MEDIA_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  ogv: 'video/ogg',
};
const MEDIA_MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/ogg': 'ogv',
};
const IMAGE_EXTS = new Set(['png', 'jpg', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const ATTACHMENT_KINDS = new Set(['image', 'video', 'frame']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_SYSTEM_PROMPT =
  'You are a thoughtful, immersive roleplay partner. Stay in character, ' +
  'respect the scene, and write vivid but grounded prose.';

const DEFAULT_SETTINGS = Object.freeze({
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.9,
  maxTokens: 1200,
  searchEnabled: false,
  searchProvider: 'duckduckgo',
  searchBaseUrl: '',
  userName: 'You',
  contextLimit: 8192,
  imageBaseUrl: '',
  imageApiKey: '',
  imageModel: 'gpt-image-1',
  imageSize: '1024x1024',
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const nowIso = () => new Date().toISOString();

function clampNumber(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number.parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cleanString(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  // 0600: settings can hold an API key; chats are still plain local JSON.
  await fsp.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fsp.rename(tmp, file);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

async function loadSettings() {
  let stored = {};
  try {
    stored = JSON.parse(await fsp.readFile(SETTINGS_PATH, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[settings] could not read:', err.message);
  }
  const merged = {
    baseUrl: cleanString(stored.baseUrl, 500) || DEFAULT_SETTINGS.baseUrl,
    apiKey: cleanString(stored.apiKey, 4000),
    model: cleanString(stored.model, 200) || DEFAULT_SETTINGS.model,
    temperature: clampNumber(stored.temperature, 0, 2, DEFAULT_SETTINGS.temperature),
    maxTokens: Math.round(clampNumber(stored.maxTokens, 0, 32768, DEFAULT_SETTINGS.maxTokens)),
    searchEnabled: stored.searchEnabled === true,
    searchProvider: stored.searchProvider === 'searxng' ? 'searxng' : 'duckduckgo',
    searchBaseUrl: cleanString(stored.searchBaseUrl, 500).trim(),
    userName: cleanString(stored.userName, 100).trim() || 'You',
    contextLimit: Math.round(clampNumber(stored.contextLimit, 512, 2000000, DEFAULT_SETTINGS.contextLimit)),
    imageBaseUrl: cleanString(stored.imageBaseUrl, 500).trim(),
    imageApiKey: cleanString(stored.imageApiKey, 4000),
    imageModel: cleanString(stored.imageModel, 200).trim() || DEFAULT_SETTINGS.imageModel,
    imageSize: cleanString(stored.imageSize, 40).trim() || DEFAULT_SETTINGS.imageSize,
  };
  return merged;
}

async function saveSettings(settings) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(SETTINGS_PATH, settings);
}

function publicSettings(settings) {
  const key = settings.apiKey;
  return {
    baseUrl: settings.baseUrl,
    model: settings.model,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
    searchEnabled: settings.searchEnabled === true,
    searchProvider: settings.searchProvider,
    searchBaseUrl: settings.searchBaseUrl,
    userName: settings.userName,
    contextLimit: settings.contextLimit,
    imageBaseUrl: settings.imageBaseUrl,
    imageModel: settings.imageModel,
    imageSize: settings.imageSize,
    hasImageKey: settings.imageApiKey.length > 0,
    hasKey: key.length > 0,
    keyMask: key.length > 0 ? `${'•'.repeat(Math.min(12, Math.max(0, key.length - 4)))}${key.slice(-4)}` : '',
  };
}

function normalizeBaseUrl(raw) {
  const value = cleanString(raw, 500).trim().replace(/\/+$/, '');
  if (!value) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'Base URL must be a valid http(s) URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'Base URL must use http or https.');
  }
  return url.toString().replace(/\/+$/, '');
}

function endpointFor(baseUrl, suffix) {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith(suffix)) return clean;
  return `${clean}${suffix}`;
}

// ---------------------------------------------------------------------------
// Simulations
// ---------------------------------------------------------------------------

function simPath(id) {
  return path.join(SIM_DIR, `${id}.json`);
}

const EXT_RE = /^[a-z0-9]{1,8}$/;

function attachmentFile(id, ext) {
  return path.join(ATTACH_DIR, `${id}.${ext}`);
}

function attachmentUrl(attachment) {
  return `/api/attachments/${attachment.id}.${attachment.ext}`;
}

function normalizeAttachment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && UUID_RE.test(raw.id) ? raw.id : '';
  const ext = typeof raw.ext === 'string' && EXT_RE.test(raw.ext) ? raw.ext : '';
  if (!id || !MEDIA_TYPES[ext]) return null;

  const fallbackKind = VIDEO_EXTS.has(ext) ? 'video' : 'image';
  const kind = ATTACHMENT_KINDS.has(raw.kind) ? raw.kind : fallbackKind;
  const parentId =
    typeof raw.parentId === 'string' && UUID_RE.test(raw.parentId) ? raw.parentId : '';
  const name =
    cleanString(raw.name, 300).replace(/[\u0000-\u001f]/g, '').trim() || `${kind}.${ext}`;
  const width = Number.isFinite(raw.width) ? Math.round(clampNumber(raw.width, 1, 20000, 0)) : 0;
  const height = Number.isFinite(raw.height) ? Math.round(clampNumber(raw.height, 1, 20000, 0)) : 0;
  const durationMs = Number.isFinite(raw.durationMs)
    ? Math.round(clampNumber(raw.durationMs, 0, 24 * 60 * 60 * 1000, 0))
    : 0;
  const atMs = Number.isFinite(raw.atMs) ? Math.round(clampNumber(raw.atMs, 0, 24 * 60 * 60 * 1000, 0)) : 0;

  const attachment = {
    id,
    ext,
    kind,
    mime: MEDIA_TYPES[ext],
    name,
    width,
    height,
    url: attachmentUrl({ id, ext }),
  };
  if (kind === 'video' && durationMs > 0) attachment.durationMs = durationMs;
  if (kind === 'frame') {
    if (parentId) attachment.parentId = parentId;
    attachment.atMs = atMs;
  }
  return attachment;
}

function normalizeAttachments(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeAttachment).filter(Boolean);
}

function newMessage(role, content, attachments) {
  const message = {
    id: randomUUID(),
    role,
    content: typeof content === 'string' ? content : '',
    createdAt: nowIso(),
  };
  const list = normalizeAttachments(attachments);
  if (list.length > 0) message.attachments = list;
  return message;
}

function normalizeStringArray(raw, maxItems, maxLength) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const value = cleanString(item, maxLength).trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeCharacter(raw, requireName) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanString(raw.name, 200).trim();
  if (requireName && !name) return null;
  const character = {
    name,
    description: cleanString(raw.description, 20000),
    personality: cleanString(raw.personality, 10000),
    scenario: cleanString(raw.scenario, 10000),
    firstMessage: cleanString(raw.firstMessage, 20000),
    exampleDialogue: cleanString(raw.exampleDialogue, 20000),
    creator: cleanString(raw.creator, 200).trim(),
    tags: normalizeStringArray(raw.tags, 20, 60),
  };
  if (!character.name && !character.description && !character.personality && !character.scenario) {
    return null;
  }
  return character;
}

function normalizeRosterCharacter(raw) {
  const character = normalizeCharacter(raw, true);
  if (!character) return null;
  const id = typeof raw.id === 'string' && UUID_RE.test(raw.id) ? raw.id : randomUUID();
  return { id, ...character };
}

function normalizeLorebook(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 500)
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const content = cleanString(entry.content, 20000).trim();
      if (!content) return null;
      return {
        id: typeof entry.id === 'string' && UUID_RE.test(entry.id) ? entry.id : randomUUID(),
        keys: normalizeStringArray(entry.keys, 30, 80),
        content,
        enabled: entry.enabled !== false,
        alwaysOn: entry.alwaysOn === true,
      };
    })
    .filter(Boolean);
}

function normalizePromptConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    userName: cleanString(source.userName, 100).trim() || DEFAULT_PROMPT_CONFIG.userName,
    authorNote: cleanString(source.authorNote, 20000),
    authorNoteDepth: Math.round(clampNumber(source.authorNoteDepth, 0, 200, DEFAULT_PROMPT_CONFIG.authorNoteDepth)),
    postHistory: cleanString(source.postHistory, 20000),
    systemSuffix: cleanString(source.systemSuffix, 20000),
  };
}

function normalizeSimulation(raw) {
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const normalizedMessages = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => {
      const attachments = normalizeAttachments(m.attachments);
      const variants = Array.isArray(m.variants)
        ? m.variants.filter((value) => typeof value === 'string').slice(0, 50)
        : [];
      let content = typeof m.content === 'string' ? m.content : '';
      let variantIndex = 0;
      if (variants.length > 0) {
        variantIndex = Math.round(clampNumber(m.variantIndex, 0, variants.length - 1, variants.length - 1));
        content = variants[variantIndex];
      }
      return {
        id: typeof m.id === 'string' ? m.id : randomUUID(),
        role: m.role,
        content,
        createdAt: m.createdAt || nowIso(),
        ...(typeof m.speakerId === 'string' && UUID_RE.test(m.speakerId) ? { speakerId: m.speakerId } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(variants.length > 1 ? { variants, variantIndex } : {}),
      };
    });

  return {
    id: raw.id,
    title: cleanString(raw.title, 200) || 'Untitled simulation',
    systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : '',
    model: typeof raw.model === 'string' ? cleanString(raw.model, 200).trim() : '',
    temperature: typeof raw.temperature === 'number' ? clampNumber(raw.temperature, 0, 2, 0.9) : null,
    createdAt: raw.createdAt || nowIso(),
    updatedAt: raw.updatedAt || raw.createdAt || nowIso(),
    avatar: cleanString(raw.avatar, 400000),
    character: normalizeCharacter(raw.character, false),
    characters: Array.isArray(raw.characters)
      ? raw.characters.map(normalizeRosterCharacter).filter(Boolean)
      : [],
    lorebook: normalizeLorebook(raw.lorebook),
    memory: cleanString(raw.memory, 20000),
    promptConfig: normalizePromptConfig(raw.promptConfig),
    contextSummary: cleanString(raw.contextSummary, 50000),
    summaryUpTo: Math.round(
      clampNumber(raw.summaryUpTo, 0, normalizedMessages.length, 0),
    ),
    tags: normalizeStringArray(raw.tags, 20, 40),
    folder: cleanString(raw.folder, 100).trim(),
    speakerId: typeof raw.speakerId === 'string' && UUID_RE.test(raw.speakerId) ? raw.speakerId : '',
    messages: normalizedMessages,
  };
}

async function loadSimulation(id) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Simulation not found.');
  try {
    const raw = JSON.parse(await fsp.readFile(simPath(id), 'utf8'));
    return normalizeSimulation({ ...raw, id });
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, 'Simulation not found.');
    if (err instanceof HttpError) throw err;
    throw new HttpError(500, 'Could not read the simulation.');
  }
}

async function saveSimulation(sim) {
  sim.updatedAt = nowIso();
  await fsp.mkdir(SIM_DIR, { recursive: true });
  await writeJsonAtomic(simPath(sim.id), sim);
}

async function listSimulations() {
  let files = [];
  try {
    files = await fsp.readdir(SIM_DIR);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const sims = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const id = file.slice(0, -5);
    if (!UUID_RE.test(id)) continue;
    try {
      const raw = JSON.parse(await fsp.readFile(path.join(SIM_DIR, file), 'utf8'));
      const sim = normalizeSimulation({ ...raw, id });
      sims.push({
        id: sim.id,
        title: sim.title,
        preview: (
          sim.systemPrompt ||
          sim.character?.description ||
          sim.contextSummary ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180),
        messageCount: sim.messages.length,
        model: sim.model,
        tags: sim.tags,
        folder: sim.folder,
        characterName: sim.character?.name || '',
        avatar: sim.avatar || '',
        createdAt: sim.createdAt,
        updatedAt: sim.updatedAt,
      });
    } catch (err) {
      console.warn(`[sims] skipping unreadable ${file}: ${err.message}`);
    }
  }
  return sims.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// ---------------------------------------------------------------------------
// Upstream chat completion
// ---------------------------------------------------------------------------

// Resolves the endpoint, model, headers, and temperature a simulation talks to.
function upstreamTarget(settings, sim, keyOverride) {
  const baseUrl = normalizeBaseUrl(settings.baseUrl);
  if (!baseUrl) throw new HttpError(400, 'Set a base URL in Settings first.');

  const model = (sim.model || '').trim() || settings.model;
  if (!model) throw new HttpError(400, 'Set a model name in Settings first.');

  const apiKey = (keyOverride ?? settings.apiKey).trim();
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  return {
    model,
    headers,
    url: endpointFor(baseUrl, '/chat/completions'),
    temperature: Number.isFinite(sim.temperature) ? sim.temperature : settings.temperature,
  };
}

// System prompt, then the transcript after the summarized point, with the
// author's note injected at depth and post-history instructions last.
async function conversationMessages(sim, settings) {
  const upTo = summaryUpTo(sim);
  const transcript = sim.messages
    .slice(-8)
    .map((m) => m.content)
    .join('\n');
  let system = buildSystemPrompt(sim, settings, transcript);
  if (settings?.searchEnabled) system += `\n\n${SEARCH_SYSTEM_HINT}`;

  const outbound = [{ role: 'system', content: system }];
  const history = await historyMessages(sim, upTo);

  const note = authorNote(sim, settings);
  if (note) {
    const depth = Math.max(
      0,
      Math.min(sim.promptConfig?.authorNoteDepth ?? 4, history.length),
    );
    history.splice(history.length - depth, 0, {
      role: 'system',
      content: `Author's note: ${note}`,
    });
  }

  outbound.push(...history);

  const post = postHistory(sim, settings);
  if (post) outbound.push({ role: 'system', content: post });
  return outbound;
}

async function historyMessages(sim, startIndex = 0) {
  const outbound = [];
  const messages = sim.messages.slice(Math.max(0, startIndex));
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const content = await messageContent(m);
    if (Array.isArray(content)) {
      if (content.length > 0) outbound.push({ role: m.role, content });
    } else if (content) {
      outbound.push({ role: m.role, content });
    }
  }
  return outbound;
}

// Attachments ride the OpenAI vision shape: a content array of text and
// image_url parts. Images travel inline as data URLs — the upstream server
// never needs a second round trip to fetch them. Video never goes upstream;
// its sampled frames do, plus a text note that names the clip and timestamps.
async function messageContent(m) {
  const attachments = Array.isArray(m.attachments) ? m.attachments : [];
  if (m.role !== 'user' || attachments.length === 0) return m.content || '';

  const parts = [];
  if ((m.content || '').trim()) parts.push({ type: 'text', text: m.content });

  const videos = attachments.filter((attachment) => attachment.kind === 'video');
  const standalone = attachments.filter((attachment) => attachment.kind !== 'video' && !attachment.parentId);

  for (const video of videos) {
    const frames = attachments
      .filter((attachment) => attachment.parentId === video.id)
      .sort((a, b) => (a.atMs || 0) - (b.atMs || 0));
    const seconds = video.durationMs ? (video.durationMs / 1000).toFixed(1) : '?';
    const stamps = frames.map((frame) => `${((frame.atMs || 0) / 1000).toFixed(1)}s`).join(', ');
    parts.push({
      type: 'text',
      text:
        `Video "${video.name}" (${seconds}s). ` +
        (frames.length > 0
          ? `${frames.length} frames sampled at ${stamps}, in order.`
          : 'No frames could be sampled; the clip content is unavailable.'),
    });
    for (const frame of frames) {
      const base64 = await readAttachmentBase64(frame);
      if (!base64) continue;
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${frame.mime};base64,${base64}` },
      });
    }
  }

  for (const attachment of standalone) {
    const base64 = await readAttachmentBase64(attachment);
    if (!base64) continue;
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${attachment.mime};base64,${base64}` },
    });
  }

  return parts.length > 0 ? parts : m.content || '';
}

async function readAttachmentBase64(attachment) {
  try {
    const buffer = await fsp.readFile(attachmentFile(attachment.id, attachment.ext));
    if (buffer.length === 0) throw new Error('empty file');
    return buffer.toString('base64');
  } catch (err) {
    // One missing image should not poison the whole transcript.
    console.warn(`[attachments] skipping ${attachment.id}: ${err.message}`);
    return '';
  }
}

// Reject references to files that are gone before they land in the transcript.
async function existingAttachments(list) {
  const kept = [];
  for (const attachment of list) {
    try {
      const stat = await fsp.stat(attachmentFile(attachment.id, attachment.ext));
      if (stat.isFile() && stat.size > 0) kept.push(attachment);
    } catch {
      /* missing file */
    }
  }
  if (kept.length !== list.length) {
    throw new HttpError(400, 'One of those attachments is no longer available. Attach it again.');
  }
  return kept;
}

function sniffImageExt(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  if (buffer.length >= 6 && buffer.toString('ascii', 0, 6) === 'GIF8') return 'gif';
  return '';
}

function sniffVideoExt(buffer) {
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return 'webm';
  }
  if (buffer.length >= 4 && buffer.toString('ascii', 0, 4) === 'OggS') return 'ogv';
  return '';
}

function sniffMediaExt(buffer) {
  return sniffImageExt(buffer) || sniffVideoExt(buffer);
}

// Declared extension must match the bytes. MOV/M4V are MP4 containers, so the
// ftyp sniff accepts all three.
function mediaMatches(ext, sniffed) {
  if (!sniffed) return false;
  if (IMAGE_EXTS.has(ext)) return sniffed === ext;
  if (ext === 'mp4' || ext === 'mov' || ext === 'm4v') return sniffed === 'mp4';
  return sniffed === ext;
}

async function upstreamFailure(response) {
  const text = await response.text().catch(() => '');
  let detail = '';
  try {
    const parsed = JSON.parse(text);
    detail = parsed?.error?.message || parsed?.error || parsed?.message || '';
  } catch {
    detail = text;
  }
  detail = String(detail || '').trim().slice(0, 500);
  return new HttpError(
    502,
    `The upstream server returned ${response.status}${detail ? `: ${detail}` : '.'}`,
  );
}

function timeoutSignal(signal) {
  return signal
    ? AbortSignal.any([signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)])
    : AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
}

async function requestCompletion({ settings, sim, keyOverride, messages, tools, signal }) {
  const target = upstreamTarget(settings, sim, keyOverride);

  const payload = {
    model: target.model,
    messages,
    stream: true,
    temperature: target.temperature,
  };
  if (settings.maxTokens > 0) payload.max_tokens = settings.maxTokens;
  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  const headers = { ...target.headers, Accept: 'text/event-stream, application/json' };
  const response = await fetch(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: timeoutSignal(signal),
  });

  if (!response.ok) throw await upstreamFailure(response);

  return { response, model: target.model, sentTools: Boolean(payload.tools) };
}

// Reads one completion, forwarding text deltas and collecting tool calls.
// Works for SSE and for servers that ignore `stream: true`.
// Retries once without tools when a server rejects the tools payload.
async function startCompletion({ settings, sim, keyOverride, messages, tools, signal }) {
  try {
    const completion = await requestCompletion({
      settings,
      sim,
      keyOverride,
      messages,
      tools,
      signal,
    });
    return { completion, tools };
  } catch (err) {
    if (tools && err instanceof HttpError && /tool/i.test(err.message)) {
      const completion = await requestCompletion({
        settings,
        sim,
        keyOverride,
        messages,
        tools: null,
        signal,
      });
      return { completion, tools: null };
    }
    throw err;
  }
}

async function consumeCompletion(response, onDelta) {
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let finished = false;
  let sawData = false;
  const toolCalls = new Map();

  const mergeToolDelta = (entry) => {
    if (!entry || typeof entry !== 'object') return;
    const index = Number.isInteger(entry.index) ? entry.index : toolCalls.size;
    const current =
      toolCalls.get(index) || { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (typeof entry.id === 'string' && entry.id) current.id = entry.id;
    if (typeof entry.type === 'string' && entry.type) current.type = entry.type;
    const fn = entry.function;
    if (fn && typeof fn === 'object') {
      if (typeof fn.name === 'string' && fn.name) current.function.name += fn.name;
      if (typeof fn.arguments === 'string') current.function.arguments += fn.arguments;
    }
    toolCalls.set(index, current);
  };

  const handlePayload = (parsed) => {
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.error) throw new Error(parsed.error.message || String(parsed.error));
    const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null;
    if (!choice) return;
    if (choice.finish_reason) finished = true;
    const delta = choice.delta;
    if (delta) {
      if (Array.isArray(delta.tool_calls)) delta.tool_calls.forEach(mergeToolDelta);
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        onDelta(delta.content);
      }
    }
    const message = choice.message;
    if (message) {
      if (Array.isArray(message.tool_calls)) message.tool_calls.forEach(mergeToolDelta);
      if (typeof message.content === 'string' && message.content) {
        text += message.content;
        onDelta(message.content);
      }
    }
    if (typeof choice.text === 'string' && choice.text) {
      text += choice.text;
      onDelta(choice.text);
    }
  };

  const isEventStream = (response.headers.get('content-type') || '').includes('text/event-stream');

  if (!isEventStream) {
    const raw = await response.text();
    let parsed = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
    sawData = true;
    handlePayload(parsed);
    finished = true;
  } else {
    const reader = response.body.getReader();
    let sawDone = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '').trim();
        buffer = buffer.slice(newline + 1);
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        sawData = true;
        if (data === '[DONE]') {
          finished = true;
          sawDone = true;
          break;
        }
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        handlePayload(parsed);
      }

      if (sawDone) {
        // Some servers keep the connection open after [DONE]; don't wait on them.
        await reader.cancel().catch(() => {});
        break;
      }
    }

    // Flush a final line that arrived without a trailing newline.
    const leftover = buffer.trim();
    if (leftover.startsWith('data:')) {
      const data = leftover.slice(5).trim();
      if (data && data !== '[DONE]') {
        try {
          handlePayload(JSON.parse(data));
        } catch {
          /* ignore trailing garbage */
        }
      }
    }
  }

  if (!sawData) throw new Error('The upstream server sent no data.');
  const calls = Array.from(toolCalls.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.function.name);

  return { text, toolCalls: calls, finished };
}

// The suggestion is the player's next turn, so the instruction has to make the
// model speak as the player and stop where the other side gets to answer.
const SUGGESTION_RULES = [
  'You are drafting the next message for the player — the person chatting with the simulation.',
  'Write exactly one message, in the same voice, tense, person, and level of detail the player has used.',
  'React to the latest turn in the scene and move it forward from the player\'s side.',
  'Do not speak, act, or decide anything for the simulation or any other character.',
  'Return only the message text. No quotes, no name prefix, no labels, no explanation.',
].join(' ');

function suggestionTrigger(draft) {
  const base =
    'Write the next message for me — the player — in my voice. ' +
    'React to the latest turn and move the scene forward from my side. ' +
    'Return only the message text.';
  if (!draft) return base;
  return `${base} I already started it with ${JSON.stringify(
    draft,
  )}. Keep that exact opening and finish the message from there.`;
}

async function requestSuggestion({ settings, sim, draft, signal }) {
  const target = upstreamTarget(settings, sim);
  const rules = draft
    ? `${SUGGESTION_RULES} The player has already started typing this turn; keep their text as the opening.`
    : SUGGESTION_RULES;

  const transcript = sim.messages
    .slice(-8)
    .map((m) => m.content)
    .join('\n');
  const base = buildSystemPrompt(sim, settings, transcript);
  const messages = [
    { role: 'system', content: `${base}\n\n${rules}` },
    ...(await historyMessages(sim, summaryUpTo(sim))),
  ];
  // Some OpenAI-compatible servers require the final turn to come from the
  // user, so the drafting instruction is the last message rather than a
  // trailing system prompt.
  messages.push({ role: 'user', content: suggestionTrigger(draft) });

  const payload = {
    model: target.model,
    messages,
    stream: false,
    temperature: target.temperature,
  };
  if (settings.maxTokens > 0) payload.max_tokens = settings.maxTokens;

  const response = await fetch(target.url, {
    method: 'POST',
    headers: { ...target.headers, Accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: timeoutSignal(signal),
  });

  if (!response.ok) throw await upstreamFailure(response);

  const data = await response.json().catch(() => null);
  const text = cleanSuggestion(extractText(data));
  if (!text) throw new HttpError(502, 'The model returned an empty suggestion.');

  return { text, model: target.model };
}

function cleanSuggestion(raw) {
  let value = String(raw || '').trim();
  value = value.replace(/^(?:you|player|user)\s*:\s*/i, '').trim();
  if (value.length > 2) {
    const first = value[0];
    const last = value[value.length - 1];
    const paired =
      (first === '"' && last === '"') || (first === '“' && last === '”') || (first === '`' && last === '`');
    if (paired) {
      const inner = value.slice(1, -1).trim();
      if (inner && !/[`"“”]/.test(inner)) value = inner;
    }
  }
  return value;
}

function extractText(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const choice = Array.isArray(obj.choices) ? obj.choices[0] : null;
  if (!choice) return '';
  const delta = choice.delta;
  if (delta && typeof delta.content === 'string') return delta.content;
  const message = choice.message;
  if (message && typeof message.content === 'string') return message.content;
  if (typeof choice.text === 'string') return choice.text;
  return '';
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async function handleGetSettings(req, res) {
  sendJson(res, 200, publicSettings(await loadSettings()));
}

async function handlePutSettings(req, res) {
  const body = await readJsonBody(req);
  const current = await loadSettings();
  const next = { ...current };

  if (body.baseUrl !== undefined) {
    const baseUrl = normalizeBaseUrl(body.baseUrl);
    if (!baseUrl) throw new HttpError(400, 'Base URL cannot be empty.');
    next.baseUrl = baseUrl;
  }
  if (body.model !== undefined) {
    const model = cleanString(body.model, 200).trim();
    if (!model) throw new HttpError(400, 'Model name cannot be empty.');
    next.model = model;
  }
  if (body.apiKey !== undefined) {
    const key = cleanString(body.apiKey, 4000).trim();
    if (key) next.apiKey = key;
  }
  if (body.clearKey === true) next.apiKey = '';
  if (body.temperature !== undefined) {
    next.temperature = clampNumber(body.temperature, 0, 2, current.temperature);
  }
  if (body.maxTokens !== undefined) {
    next.maxTokens = Math.round(clampNumber(body.maxTokens, 0, 32768, current.maxTokens));
  }
  if (body.searchEnabled !== undefined) {
    next.searchEnabled = body.searchEnabled === true;
  }
  if (body.searchProvider !== undefined) {
    next.searchProvider = body.searchProvider === 'searxng' ? 'searxng' : 'duckduckgo';
  }
  if (body.searchBaseUrl !== undefined) {
    next.searchBaseUrl = cleanString(body.searchBaseUrl, 500).trim();
  }
  if (body.userName !== undefined) {
    next.userName = cleanString(body.userName, 100).trim() || 'You';
  }
  if (body.contextLimit !== undefined) {
    next.contextLimit = Math.round(clampNumber(body.contextLimit, 512, 2000000, current.contextLimit));
  }
  if (body.imageBaseUrl !== undefined) {
    next.imageBaseUrl = normalizeBaseUrl(body.imageBaseUrl) || '';
  }
  if (body.imageModel !== undefined) {
    next.imageModel = cleanString(body.imageModel, 200).trim() || DEFAULT_SETTINGS.imageModel;
  }
  if (body.imageSize !== undefined) {
    next.imageSize = cleanString(body.imageSize, 40).trim() || DEFAULT_SETTINGS.imageSize;
  }
  if (body.imageApiKey !== undefined) {
    const key = cleanString(body.imageApiKey, 4000).trim();
    if (key) next.imageApiKey = key;
  }
  if (body.clearImageKey === true) next.imageApiKey = '';

  await saveSettings(next);
  sendJson(res, 200, publicSettings(next));
}

async function handleTestConnection(req, res) {
  const body = await readJsonBody(req);
  const saved = await loadSettings();

  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(body.baseUrl ?? saved.baseUrl);
  } catch (err) {
    return sendJson(res, 200, { ok: false, error: err.message });
  }

  const key = (typeof body.apiKey === 'string' && body.apiKey.trim()) || saved.apiKey;
  const headers = { Accept: 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  // Accept a pasted full completions URL for chat, but list models from its root.
  const modelsBase = baseUrl.replace(/\/chat\/completions$/, '');

  try {
    const response = await fetch(endpointFor(modelsBase, '/models'), {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return sendJson(res, 200, {
        ok: false,
        error: `Server replied ${response.status}${text ? `: ${text.slice(0, 300)}` : '.'}`,
      });
    }
    const data = await response.json().catch(() => ({}));
    const models = Array.isArray(data?.data)
      ? data.data.map((m) => m?.id).filter((id) => typeof id === 'string')
      : [];
    return sendJson(res, 200, { ok: true, models: models.slice(0, 300) });
  } catch (err) {
    return sendJson(res, 200, { ok: false, error: `Could not reach the server: ${err.message}` });
  }
}

async function handleListSimulations(req, res) {
  sendJson(res, 200, { simulations: await listSimulations() });
}

async function handleGetModels(req, res) {
  const settings = await loadSettings();
  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(settings.baseUrl);
  } catch (err) {
    return sendJson(res, 200, { models: [], error: err.message });
  }
  if (!baseUrl) return sendJson(res, 200, { models: [], error: 'Set a base URL in Settings first.' });

  const headers = { Accept: 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  const modelsBase = baseUrl.replace(/\/chat\/completions$/, '');

  try {
    const response = await fetch(endpointFor(modelsBase, '/models'), {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      return sendJson(res, 200, { models: [], error: `Server replied ${response.status}.` });
    }
    const data = await response.json().catch(() => ({}));
    const models = Array.isArray(data?.data)
      ? data.data.map((m) => m?.id).filter((id) => typeof id === 'string')
      : [];
    return sendJson(res, 200, { models });
  } catch (err) {
    return sendJson(res, 200, { models: [], error: `Could not reach the server: ${err.message}` });
  }
}

async function handleCreateSimulation(req, res) {
  const body = await readJsonBody(req);
  const sim = normalizeSimulation({
    ...body,
    id: randomUUID(),
    title: cleanString(body.title, 200).trim() || 'Untitled simulation',
    systemPrompt: cleanString(body.systemPrompt, 200000),
    model: cleanString(body.model, 200).trim(),
    messages: Array.isArray(body.messages) ? body.messages : [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  await saveSimulation(sim);
  sendJson(res, 201, { simulation: sim });
}

async function handleGetSimulation(req, res, id) {
  sendJson(res, 200, { simulation: await loadSimulation(id) });
}

async function handlePatchSimulation(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);

  if (body.title !== undefined) {
    sim.title = cleanString(body.title, 200).trim() || 'Untitled simulation';
  }
  if (body.systemPrompt !== undefined) {
    sim.systemPrompt = cleanString(body.systemPrompt, 200000);
  }
  if (body.model !== undefined) {
    sim.model = cleanString(body.model, 200).trim();
  }
  if (body.temperature !== undefined) {
    if (body.temperature === null || body.temperature === '') {
      sim.temperature = null;
    } else {
      sim.temperature = clampNumber(body.temperature, 0, 2, 0.9);
    }
  }
  if (body.character !== undefined) {
    sim.character = normalizeCharacter(body.character, false);
  }
  if (body.characters !== undefined) {
    sim.characters = Array.isArray(body.characters)
      ? body.characters.map(normalizeRosterCharacter).filter(Boolean)
      : [];
  }
  if (body.lorebook !== undefined) {
    sim.lorebook = normalizeLorebook(body.lorebook);
  }
  if (body.memory !== undefined) {
    sim.memory = cleanString(body.memory, 20000);
  }
  if (body.promptConfig !== undefined) {
    sim.promptConfig = normalizePromptConfig(body.promptConfig);
  }
  if (body.contextSummary !== undefined) {
    sim.contextSummary = cleanString(body.contextSummary, 50000);
  }
  if (body.summaryUpTo !== undefined) {
    sim.summaryUpTo = Math.round(clampNumber(body.summaryUpTo, 0, sim.messages.length, 0));
  }
  if (body.tags !== undefined) {
    sim.tags = normalizeStringArray(body.tags, 20, 40);
  }
  if (body.folder !== undefined) {
    sim.folder = cleanString(body.folder, 100).trim();
  }
  if (body.avatar !== undefined) {
    sim.avatar = cleanString(body.avatar, 400000);
  }
  if (body.speakerId !== undefined) {
    sim.speakerId = body.speakerId === '' ? '' : (UUID_RE.test(body.speakerId) ? body.speakerId : '');
  }

  await saveSimulation(sim);
  sendJson(res, 200, { simulation: sim });
}

async function handleUploadAttachment(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const requestedKind = url.searchParams.get('kind');
  const kind = ATTACHMENT_KINDS.has(requestedKind) ? requestedKind : 'image';
  const name = cleanString(url.searchParams.get('name') || '', 300).trim();
  const parentId = url.searchParams.get('parentId') || '';
  const width = Number.parseInt(url.searchParams.get('width') || '', 10);
  const height = Number.parseInt(url.searchParams.get('height') || '', 10);
  const durationMs = Number.parseInt(url.searchParams.get('durationMs') || '', 10);
  const atMs = Number.parseInt(url.searchParams.get('atMs') || '', 10);

  const declared = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = MEDIA_MIME_TO_EXT[declared];
  if (!ext) {
    throw new HttpError(415, 'Unsupported media type. Images and common video formats only.');
  }
  const wantsVideo = VIDEO_EXTS.has(ext);
  if (kind === 'video' && !wantsVideo) throw new HttpError(415, 'A video attachment needs a video file.');
  if (kind !== 'video' && wantsVideo) throw new HttpError(415, 'A video file needs kind=video.');

  const id = randomUUID();
  await fsp.mkdir(ATTACH_DIR, { recursive: true });
  const file = attachmentFile(id, ext);
  const tmp = `${file}.${process.pid}.tmp`;

  const headChunks = [];
  let headLength = 0;
  let total = 0;

  await new Promise((resolve, reject) => {
    const out = createWriteStream(tmp, { mode: 0o600 });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      fsp.unlink(tmp).catch(() => {});
      reject(err);
    };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (headLength < 32) {
        const take = Math.min(32 - headLength, chunk.length);
        headChunks.push(chunk.subarray(0, take));
        headLength += take;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });
    req.on('end', () => {
      if (settled) return;
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve();
      });
    });
    req.on('error', fail);
    out.on('error', fail);
  });

  try {
    if (total === 0) throw new HttpError(400, 'The uploaded file is empty.');
    const head = Buffer.concat(headChunks);
    const sniffed = sniffMediaExt(head);
    if (!mediaMatches(ext, sniffed)) {
      throw new HttpError(415, 'The file contents do not match its declared type.');
    }
    const attachment = normalizeAttachment({
      id,
      ext,
      kind,
      name: name || `${kind}.${ext}`,
      width,
      height,
      parentId,
      durationMs,
      atMs,
    });
    if (!attachment) throw new HttpError(400, 'Could not read the attachment metadata.');
    await fsp.rename(tmp, file);
    sendJson(res, 201, { attachment });
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

async function handleGetAttachment(req, res, file) {
  const match = /^([0-9a-f-]{36})\.([a-z0-9]{1,8})$/i.exec(file);
  if (!match || !UUID_RE.test(match[1]) || !MEDIA_TYPES[match[2]]) {
    throw new HttpError(404, 'Attachment not found.');
  }
  const target = attachmentFile(match[1], match[2]);
  let stat;
  try {
    stat = await fsp.stat(target);
  } catch {
    throw new HttpError(404, 'Attachment not found.');
  }
  if (!stat.isFile()) throw new HttpError(404, 'Attachment not found.');

  const type = MEDIA_TYPES[match[2]];
  const baseHeaders = {
    'Content-Type': type,
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };

  const range = req.headers.range;
  if (typeof range === 'string' && /^bytes=/.test(range)) {
    const spec = range.slice(6).split(',')[0].trim();
    const [rawStart, rawEnd] = spec.split('-');
    let start = rawStart === '' ? null : Number.parseInt(rawStart, 10);
    let end = rawEnd === '' || rawEnd === undefined ? null : Number.parseInt(rawEnd, 10);

    if (start === null && end === null) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    if (start === null) {
      // Suffix range: the last N bytes.
      const suffix = Math.max(0, end || 0);
      start = Math.max(0, stat.size - suffix);
      end = stat.size - 1;
    } else {
      if (end === null || end >= stat.size) end = stat.size - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1,
    });
    createReadStream(target, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...baseHeaders, 'Content-Length': stat.size });
  createReadStream(target).pipe(res);
}

async function handleDeleteSimulation(req, res, id) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Simulation not found.');
  let deleted = null;
  try {
    deleted = await loadSimulation(id);
    await fsp.unlink(simPath(id));
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof HttpError) throw new HttpError(404, 'Simulation not found.');
    throw err;
  }
  // Attachments belong to their messages; unlink them with the simulation.
  for (const message of deleted?.messages || []) {
    for (const attachment of message.attachments || []) {
      await fsp.unlink(attachmentFile(attachment.id, attachment.ext)).catch(() => {});
    }
  }
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------------------
// Streaming chat
// ---------------------------------------------------------------------------

function sseWrite(res, payload) {
  if (res.writableEnded || res.destroyed) return false;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
  return true;
}

async function handleSendMessage(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const settings = await loadSettings();

  const retry = body.retry === true;
  const editMessageId = typeof body.editMessageId === 'string' ? body.editMessageId : '';
  const content = typeof body.content === 'string' ? body.content : '';
  const requestedAttachments = Array.isArray(body.attachments)
    ? await existingAttachments(normalizeAttachments(body.attachments))
    : [];

  let userMessage = null;
  let retryTarget = null;
  if (typeof body.speakerId === 'string') {
    sim.speakerId = body.speakerId === '' ? '' : (UUID_RE.test(body.speakerId) ? body.speakerId : sim.speakerId);
  }
  if (editMessageId) {
    const index = sim.messages.findIndex((m) => m.id === editMessageId && m.role === 'user');
    if (index === -1) throw new HttpError(404, 'That message cannot be edited.');
    const trimmed = content.trim();
    const edited = sim.messages[index];
    const currentAttachments = Array.isArray(edited.attachments) ? edited.attachments : [];
    const nextAttachments = Array.isArray(body.attachments) ? requestedAttachments : currentAttachments;
    if (!trimmed && nextAttachments.length === 0) throw new HttpError(400, 'Message is empty.');
    // Editing rewinds the conversation: drop everything after the edited turn.
    sim.messages = sim.messages.slice(0, index + 1);
    sim.messages[index].content = trimmed;
    if (nextAttachments.length > 0) {
      sim.messages[index].attachments = nextAttachments;
    } else {
      delete sim.messages[index].attachments;
    }
    userMessage = sim.messages[index];
  } else if (retry) {
    const last = sim.messages[sim.messages.length - 1];
    if (last && last.role === 'assistant') {
      retryTarget = last;
    }
    if (!sim.messages.some((m) => m.role === 'user')) {
      throw new HttpError(400, 'Nothing to regenerate yet.');
    }
  } else {
    const trimmed = content.trim();
    if (!trimmed && requestedAttachments.length === 0) throw new HttpError(400, 'Message is empty.');
    userMessage = newMessage('user', trimmed, requestedAttachments);
    if (sim.speakerId) userMessage.speakerId = sim.speakerId;
    sim.messages.push(userMessage);
  }

  await saveSimulation(sim);

  // Regeneration writes a sibling take, so the transcript sent upstream must
  // stop before the take being replaced.
  const generationSim = retryTarget
    ? { ...sim, messages: sim.messages.slice(0, -1) }
    : sim;

  // Abort the upstream request if the browser disconnects (Stop button).
  const controller = new AbortController();
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientGone = true;
      controller.abort();
    }
  });

  // Upstream connects before SSE headers go out, so failures become clean JSON.
  const messages = await conversationMessages(generationSim, settings);

  let completion;
  let activeTools = settings.searchEnabled ? TOOL_SPECS : null;
  try {
    const started = await startCompletion({
      settings,
      sim,
      keyOverride: body.apiKey,
      messages,
      tools: activeTools,
      signal: controller.signal,
    });
    completion = started.completion;
    activeTools = started.tools;
  } catch (err) {
    if (clientGone) return;
    const status = err instanceof HttpError ? err.status : 502;
    const message = err instanceof HttpError ? err.message : `Upstream request failed: ${err.message}`;
    return sendJson(res, status, { error: message, userMessage });
  }

  if (clientGone) return;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  sseWrite(res, { type: 'start', userMessage, model: completion.model });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  }, 15000);

  let full = '';
  let finished = false;

  try {
    while (true) {
      const result = await consumeCompletion(completion.response, (delta) => {
        full += delta;
        if (!clientGone) sseWrite(res, { type: 'delta', text: delta });
      });
      finished = result.finished;
      if (result.toolCalls.length === 0) break;
      if (clientGone) break;

      const prepared = result.toolCalls.map((call) => ({
        id: call.id || `call_${randomUUID()}`,
        type: call.type || 'function',
        function: call.function,
      }));

      messages.push({
        role: 'assistant',
        content: result.text || '',
        tool_calls: prepared,
      });

      for (const call of prepared) {
        let args = {};
        try {
          args = JSON.parse(call.function.arguments || '{}');
        } catch {
          args = {};
        }
        const target = args.query || args.url || args.notation || args.expression || args.place || args.timeZone || '';
        if (!clientGone) {
          sseWrite(res, { type: 'tool', status: 'running', name: call.function.name, target });
        }
        let output;
        try {
          output = await runTool(call.function.name, args, settings);
          if (!clientGone) {
            sseWrite(res, { type: 'tool', status: 'done', name: call.function.name, target });
          }
        } catch (err) {
          output = `Tool error: ${err.message}`;
          if (!clientGone) {
            sseWrite(res, {
              type: 'tool',
              status: 'error',
              name: call.function.name,
              target,
              message: err.message,
            });
          }
        }
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: output,
        });
      }

      if (clientGone) break;
      // No round cap: keep going until the model answers without tools.
      completion = await requestCompletion({
        settings,
        sim,
        keyOverride: body.apiKey,
        messages,
        tools: activeTools,
        signal: controller.signal,
      });
    }
  } catch (err) {
    if (!clientGone && err.name !== 'AbortError') {
      sseWrite(res, { type: 'error', message: err.message || 'The stream failed.' });
    }
  } finally {
    clearInterval(heartbeat);
  }

  // Persist whatever was generated, including partial output after Stop.
  let assistantMessage = null;
  if (full.trim()) {
    if (retryTarget) {
      // Regenerate keeps every take; the newest one becomes active.
      const variants = Array.isArray(retryTarget.variants) && retryTarget.variants.length > 0
        ? retryTarget.variants
        : [retryTarget.content];
      variants.push(full);
      retryTarget.variants = variants.slice(-20);
      retryTarget.variantIndex = retryTarget.variants.length - 1;
      retryTarget.content = full;
      assistantMessage = retryTarget;
    } else {
      assistantMessage = newMessage('assistant', full);
      if (sim.speakerId) assistantMessage.speakerId = sim.speakerId;
      sim.messages.push(assistantMessage);
    }
    try {
      await saveSimulation(sim);
    } catch (err) {
      console.error('[save] failed:', err.message);
    }
  }

  if (!clientGone) {
    sseWrite(res, {
      type: 'done',
      message: assistantMessage,
      stopped: !finished && full.length > 0,
      model: completion.model,
    });
    res.end();
  }

  if (full.trim() && sim.title === 'Untitled simulation') {
    generateTitle(sim, settings).catch((err) => {
      console.warn('[title] failed:', err.message);
    });
  }
}

// ---------------------------------------------------------------------------
// Suggest the player's next turn
// ---------------------------------------------------------------------------

async function handleSuggestReply(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const settings = await loadSettings();
  const draft = cleanString(typeof body.draft === 'string' ? body.draft : '', 4000).trim();

  const controller = new AbortController();
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientGone = true;
      controller.abort();
    }
  });

  try {
    const suggestion = await requestSuggestion({ settings, sim, draft, signal: controller.signal });
    if (clientGone) return;
    sendJson(res, 200, { text: suggestion.text, model: suggestion.model });
  } catch (err) {
    if (clientGone || err.name === 'AbortError') return;
    const status = err instanceof HttpError ? err.status : 502;
    const message = err instanceof HttpError ? err.message : `Upstream request failed: ${err.message}`;
    sendJson(res, status, { error: message });
  }
}

// ---------------------------------------------------------------------------
// Title, summary, branching, images, bundles
// ---------------------------------------------------------------------------

async function generateTitle(sim, settings) {
  const target = upstreamTarget(settings, sim);
  const payload = {
    model: target.model,
    messages: titleRequest(sim),
    stream: false,
    temperature: 0.6,
  };
  if (settings.maxTokens > 0) payload.max_tokens = Math.min(80, settings.maxTokens);

  const response = await fetch(target.url, {
    method: 'POST',
    headers: { ...target.headers, Accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) return;

  const data = await response.json().catch(() => null);
  const raw = cleanSuggestion(extractText(data)).replace(/^["“]|["”]$/g, '').trim();
  if (!raw) return;
  const title = raw.replace(/\s+/g, ' ').slice(0, 200);

  const fresh = await loadSimulation(sim.id);
  if (fresh.title !== 'Untitled simulation') return;
  fresh.title = title;
  await saveSimulation(fresh);
}

async function handleSummarize(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const settings = await loadSettings();
  if (sim.messages.length === 0) throw new HttpError(400, 'Nothing to summarize yet.');

  const upTo = Math.round(
    clampNumber(body.upTo, 1, sim.messages.length, Math.max(1, sim.messages.length - 6)),
  );
  const target = upstreamTarget(settings, sim);
  const payload = {
    model: target.model,
    messages: summaryRequest(sim, upTo),
    stream: false,
    temperature: 0.3,
  };
  if (settings.maxTokens > 0) payload.max_tokens = Math.min(900, settings.maxTokens);

  const response = await fetch(target.url, {
    method: 'POST',
    headers: { ...target.headers, Accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw await upstreamFailure(response);

  const data = await response.json().catch(() => null);
  const summary = cleanSuggestion(extractText(data)).trim();
  if (!summary) throw new HttpError(502, 'The model returned an empty summary.');

  sim.contextSummary = summary.slice(0, 50000);
  sim.summaryUpTo = upTo;
  await saveSimulation(sim);
  sendJson(res, 200, { simulation: sim, summary: sim.contextSummary });
}

async function handleVariant(req, res, id, messageId) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const message = sim.messages.find((m) => m.id === messageId && m.role === 'assistant');
  if (!message || !Array.isArray(message.variants) || message.variants.length === 0) {
    throw new HttpError(404, 'That message has no alternate takes.');
  }
  const index = Math.round(
    clampNumber(body.index, 0, message.variants.length - 1, message.variantIndex || 0),
  );
  message.variantIndex = index;
  message.content = message.variants[index];
  await saveSimulation(sim);
  sendJson(res, 200, { message, simulation: sim });
}

async function handleBranch(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const messageId = typeof body.messageId === 'string' ? body.messageId : '';
  let index = sim.messages.length - 1;
  if (messageId) {
    index = sim.messages.findIndex((m) => m.id === messageId);
    if (index === -1) throw new HttpError(404, 'That message is not in this simulation.');
  }
  const messages = sim.messages.slice(0, index + 1);
  if (messages.length === 0) throw new HttpError(400, 'Nothing to branch from.');

  // A branch owns its media; copy the files and remap ids so deleting either
  // side never reaps files the other still points at.
  const remap = new Map();
  for (const message of messages) {
    for (const attachment of message.attachments || []) {
      if (remap.has(attachment.id)) continue;
      const freshId = randomUUID();
      try {
        await fsp.copyFile(
          attachmentFile(attachment.id, attachment.ext),
          attachmentFile(freshId, attachment.ext),
        );
        remap.set(attachment.id, freshId);
      } catch {
        /* a missing file should not block the branch */
      }
    }
  }
  const cloned = messages.map((message) => ({
    ...message,
    ...(Array.isArray(message.attachments)
      ? {
          attachments: message.attachments.map((attachment) => {
            if (!remap.has(attachment.id)) return attachment;
            const freshId = remap.get(attachment.id);
            return {
              ...attachment,
              id: freshId,
              url: attachmentUrl({ id: freshId, ext: attachment.ext }),
            };
          }),
        }
      : {}),
  }));

  const branch = normalizeSimulation({
    ...sim,
    id: randomUUID(),
    title: `${sim.title} (branch)`,
    messages: cloned,
    contextSummary: '',
    summaryUpTo: 0,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  await saveSimulation(branch);
  sendJson(res, 201, { simulation: branch });
}

function imageEndpoint(settings) {
  const base = normalizeBaseUrl(settings.imageBaseUrl || '');
  if (!base) throw new HttpError(400, 'Set an image base URL in Settings first.');
  return endpointFor(base.replace(/\/images\/generations$/, ''), '/images/generations');
}

async function generateImage(settings, prompt) {
  const url = imageEndpoint(settings);
  const key = (settings.imageApiKey || settings.apiKey || '').trim();
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  const payload = {
    model: settings.imageModel || 'gpt-image-1',
    prompt,
    n: 1,
    size: settings.imageSize || '1024x1024',
    response_format: 'b64_json',
  };

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) throw await upstreamFailure(response);

  const data = await response.json().catch(() => ({}));
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (!item) throw new HttpError(502, 'The image server returned no image.');

  if (typeof item.b64_json === 'string' && item.b64_json) {
    return { buffer: Buffer.from(item.b64_json, 'base64'), mime: 'image/png' };
  }
  if (typeof item.url === 'string' && item.url) {
    const imageResponse = await fetch(item.url, { signal: AbortSignal.timeout(120000) });
    if (!imageResponse.ok) throw new HttpError(502, 'Could not download the generated image.');
    const buffer = Buffer.from(await imageResponse.arrayBuffer());
    return { buffer, mime: imageResponse.headers.get('content-type') || 'image/png' };
  }
  throw new HttpError(502, 'The image server returned an unusable image.');
}

async function storeGeneratedImage(settings, prompt) {
  const { buffer, mime } = await generateImage(settings, prompt);
  if (buffer.length === 0) throw new HttpError(502, 'The image server returned an empty image.');
  const ext = MEDIA_MIME_TO_EXT[mime.split(';')[0].trim().toLowerCase()] || 'png';
  const attachment = normalizeAttachment({
    id: randomUUID(),
    ext,
    kind: 'image',
    name: 'illustration.png',
  });
  await fsp.mkdir(ATTACH_DIR, { recursive: true });
  await fsp.writeFile(attachmentFile(attachment.id, attachment.ext), buffer, { mode: 0o600 });
  return attachment;
}

async function handleImages(req, res) {
  const body = await readJsonBody(req);
  const settings = await loadSettings();
  const prompt = cleanString(body.prompt, 4000).trim();
  if (!prompt) throw new HttpError(400, 'An image prompt is required.');
  const { buffer, mime } = await generateImage(settings, prompt);
  sendJson(res, 200, {
    image: `data:${mime.split(';')[0]};base64,${buffer.toString('base64')}`,
  });
}

async function handleIllustrate(req, res, id) {
  const body = await readJsonBody(req);
  const sim = await loadSimulation(id);
  const settings = await loadSettings();
  const messageId = typeof body.messageId === 'string' ? body.messageId : '';
  const message = messageId
    ? sim.messages.find((m) => m.id === messageId)
    : [...sim.messages].reverse().find((m) => m.role === 'assistant');
  const prompt = cleanString(body.prompt, 4000).trim() || illustrationPrompt(message, sim, settings);

  const attachment = await storeGeneratedImage(settings, prompt);
  const illustration = newMessage('assistant', '');
  illustration.attachments = [attachment];
  sim.messages.push(illustration);
  await saveSimulation(sim);
  sendJson(res, 201, { message: illustration, simulation: sim });
}

async function handleBundle(req, res, id) {
  const sim = await loadSimulation(id);
  const attachments = {};
  for (const message of sim.messages) {
    for (const attachment of message.attachments || []) {
      try {
        const buffer = await fsp.readFile(attachmentFile(attachment.id, attachment.ext));
        attachments[`${attachment.id}.${attachment.ext}`] = buffer.toString('base64');
      } catch {
        /* a missing file should not block the rest of the bundle */
      }
    }
  }
  sendJson(res, 200, {
    format: 'simulacrum.bundle',
    version: 1,
    exportedAt: nowIso(),
    simulation: sim,
    attachments,
  });
}

async function handleImportBundle(req, res) {
  const body = await readJsonBody(req, 512 * 1024 * 1024);
  const source = body && typeof body.simulation === 'object' ? body.simulation : body;
  if (!source || typeof source !== 'object') throw new HttpError(400, 'That bundle has no simulation.');

  const replace = body.replace === true;
  let simId = typeof source.id === 'string' && UUID_RE.test(source.id) ? source.id : randomUUID();
  if (!replace) {
    const exists = await fsp
      .access(simPath(simId))
      .then(() => true)
      .catch(() => false);
    if (exists) simId = randomUUID();
  }

  const attachments = body.attachments && typeof body.attachments === 'object' ? body.attachments : {};
  await fsp.mkdir(ATTACH_DIR, { recursive: true });
  const remap = new Map();
  for (const [name, encoded] of Object.entries(attachments)) {
    const match = /^([0-9a-f-]{36})\.([a-z0-9]{1,8})$/i.exec(name);
    if (!match || !MEDIA_TYPES[match[2]]) continue;
    if (typeof encoded !== 'string' || !encoded) continue;
    let attachmentId = match[1];
    if (!replace) {
      // A copied bundle must own its media; otherwise deleting the source
      // simulation would reap files the copy still points at.
      const freshId = randomUUID();
      remap.set(attachmentId, freshId);
      attachmentId = freshId;
    }
    await fsp.writeFile(
      attachmentFile(attachmentId, match[2]),
      Buffer.from(encoded, 'base64'),
      { mode: 0o600 },
    );
  }

  let sourceSimulation = source;
  if (remap.size > 0 && Array.isArray(source.messages)) {
    sourceSimulation = {
      ...source,
      messages: source.messages.map((message) => ({
        ...message,
        ...(Array.isArray(message.attachments)
          ? {
              attachments: message.attachments.map((attachment) => {
                if (!attachment || !remap.has(attachment.id)) return attachment;
                const freshId = remap.get(attachment.id);
                return {
                  ...attachment,
                  id: freshId,
                  url: attachmentUrl({ id: freshId, ext: attachment.ext }),
                };
              }),
            }
          : {}),
      })),
    };
  }

  const sim = normalizeSimulation({
    ...sourceSimulation,
    id: simId,
    createdAt: source.createdAt || nowIso(),
    updatedAt: nowIso(),
  });
  await saveSimulation(sim);
  sendJson(res, 201, { simulation: sim });
}


async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendError(res, 400, 'Bad path.');
  }

  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendError(res, 403, 'Forbidden.');
  }

  try {
    const data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': data.length,
    });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') {
      // Hash routing means the client only ever requests assets, but a hand-typed
      // extensionless path should still land on the app shell.
      if (!path.extname(relative)) {
        try {
          const index = await fsp.readFile(path.join(PUBLIC_DIR, 'index.html'));
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
            'Content-Length': index.length,
          });
          res.end(index);
          return;
        } catch {
          /* fall through to 404 */
        }
      }
      return sendError(res, 404, 'Not found.');
    }
    console.error('[static]', err.message);
    sendError(res, 500, 'Could not read file.');
  }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;
  const method = req.method || 'GET';

  if (!pathname.startsWith('/api/')) {
    if (method !== 'GET' && method !== 'HEAD') return sendError(res, 405, 'Method not allowed.');
    return serveStatic(req, res, pathname);
  }

  if (pathname === '/api/settings') {
    if (method === 'GET') return handleGetSettings(req, res);
    if (method === 'PUT') return handlePutSettings(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/test') {
    if (method === 'POST') return handleTestConnection(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/models') {
    if (method === 'GET') return handleGetModels(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/simulations') {
    if (method === 'GET') return handleListSimulations(req, res);
    if (method === 'POST') return handleCreateSimulation(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/attachments') {
    if (method === 'POST') return handleUploadAttachment(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  const attachmentMatch = pathname.match(/^\/api\/attachments\/([^/]+)$/);
  if (attachmentMatch) {
    if (method === 'GET') return handleGetAttachment(req, res, attachmentMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/simulations/import') {
    if (method === 'POST') return handleImportBundle(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  const simMatch = pathname.match(/^\/api\/simulations\/([^/]+)$/);
  if (simMatch) {
    const id = simMatch[1];
    if (method === 'GET') return handleGetSimulation(req, res, id);
    if (method === 'PATCH') return handlePatchSimulation(req, res, id);
    if (method === 'DELETE') return handleDeleteSimulation(req, res, id);
    return sendError(res, 405, 'Method not allowed.');
  }

  const msgMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/messages$/);
  if (msgMatch) {
    if (method === 'POST') return handleSendMessage(req, res, msgMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const suggestMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/suggest$/);
  if (suggestMatch) {
    if (method === 'POST') return handleSuggestReply(req, res, suggestMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const summarizeMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/summarize$/);
  if (summarizeMatch) {
    if (method === 'POST') return handleSummarize(req, res, summarizeMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const branchMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/branch$/);
  if (branchMatch) {
    if (method === 'POST') return handleBranch(req, res, branchMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const illustrateMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/illustrate$/);
  if (illustrateMatch) {
    if (method === 'POST') return handleIllustrate(req, res, illustrateMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const variantMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/messages\/([^/]+)\/variant$/);
  if (variantMatch) {
    if (method === 'POST') return handleVariant(req, res, variantMatch[1], variantMatch[2]);
    return sendError(res, 405, 'Method not allowed.');
  }

  const bundleMatch = pathname.match(/^\/api\/simulations\/([^/]+)\/bundle$/);
  if (bundleMatch) {
    if (method === 'GET') return handleBundle(req, res, bundleMatch[1]);
    return sendError(res, 405, 'Method not allowed.');
  }

  if (pathname === '/api/images') {
    if (method === 'POST') return handleImages(req, res);
    return sendError(res, 405, 'Method not allowed.');
  }

  sendError(res, 404, 'Unknown API route.');
}

const server = http.createServer((req, res) => {
  Promise.resolve()
    .then(() => route(req, res))
    .catch((err) => {
      if (err instanceof HttpError) {
        if (!res.headersSent) return sendError(res, err.status, err.message);
        res.end();
        return;
      }
      console.error('[server]', err);
      if (!res.headersSent) return sendError(res, 500, 'Internal server error.');
      res.end();
    });
});

async function main() {
  await fsp.mkdir(SIM_DIR, { recursive: true });
  await fsp.mkdir(ATTACH_DIR, { recursive: true });
  try {
    await fsp.access(SETTINGS_PATH);
  } catch {
    await saveSettings({ ...DEFAULT_SETTINGS });
  }
  server.listen(PORT, HOST, () => {
    console.log(`Simulacrum running at http://${HOST}:${PORT}`);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

main().catch((err) => {
  console.error('Could not start Simulacrum:', err);
  process.exit(1);
});
