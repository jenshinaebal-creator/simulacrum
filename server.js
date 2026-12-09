'use strict';

/**
 * Simulacrum — local-first roleplay server.
 *
 * Zero dependencies. Serves the frontend and proxies streaming chat requests
 * to any OpenAI-compatible endpoint. The API key lives server-side in
 * data/settings.json and is never sent back to the browser.
 */

const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const SIM_DIR = path.join(DATA_DIR, 'simulations');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const PORT = Number.parseInt(process.env.PORT ?? '6767', 10);
const HOST = process.env.HOST ?? '127.0.0.1';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 10 * 60 * 1000;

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

function newMessage(role, content) {
  return {
    id: randomUUID(),
    role,
    content: typeof content === 'string' ? content : '',
    createdAt: nowIso(),
  };
}

function normalizeSimulation(raw) {
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  return {
    id: raw.id,
    title: cleanString(raw.title, 200) || 'Untitled simulation',
    systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : '',
    model: typeof raw.model === 'string' ? raw.model : '',
    temperature: typeof raw.temperature === 'number' ? clampNumber(raw.temperature, 0, 2, 0.9) : null,
    createdAt: raw.createdAt || nowIso(),
    updatedAt: raw.updatedAt || raw.createdAt || nowIso(),
    messages: messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({
        id: typeof m.id === 'string' ? m.id : randomUUID(),
        role: m.role,
        content: typeof m.content === 'string' ? m.content : '',
        createdAt: m.createdAt || nowIso(),
      })),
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
        preview: sim.systemPrompt.replace(/\s+/g, ' ').trim().slice(0, 180),
        messageCount: sim.messages.length,
        model: sim.model,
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

// System prompt, then the transcript.
function conversationMessages(sim) {
  const systemPrompt = (sim.systemPrompt || '').trim() || DEFAULT_SYSTEM_PROMPT;
  const outbound = [{ role: 'system', content: systemPrompt }];
  for (const m of sim.messages) {
    if (m.content && (m.role === 'user' || m.role === 'assistant')) {
      outbound.push({ role: m.role, content: m.content });
    }
  }
  return outbound;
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

async function requestChatStream({ settings, sim, keyOverride, signal }) {
  const target = upstreamTarget(settings, sim, keyOverride);

  const payload = {
    model: target.model,
    messages: conversationMessages(sim),
    stream: true,
    temperature: target.temperature,
  };
  if (settings.maxTokens > 0) payload.max_tokens = settings.maxTokens;

  const headers = { ...target.headers, Accept: 'text/event-stream, application/json' };
  const response = await fetch(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: timeoutSignal(signal),
  });

  if (!response.ok) throw await upstreamFailure(response);

  return { response, url: target.url, model: target.model };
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
  const systemPrompt = (sim.systemPrompt || '').trim() || DEFAULT_SYSTEM_PROMPT;
  const rules = draft
    ? `${SUGGESTION_RULES} The player has already started typing this turn; keep their text as the opening.`
    : SUGGESTION_RULES;

  const messages = [{ role: 'system', content: `${systemPrompt}\n\n${rules}` }];
  for (const m of sim.messages) {
    if (m.content && (m.role === 'user' || m.role === 'assistant')) {
      messages.push({ role: m.role, content: m.content });
    }
  }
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

async function handleCreateSimulation(req, res) {
  const body = await readJsonBody(req);
  const sim = normalizeSimulation({
    id: randomUUID(),
    title: cleanString(body.title, 200).trim() || 'Untitled simulation',
    systemPrompt: cleanString(body.systemPrompt, 200000),
    model: cleanString(body.model, 200).trim(),
    temperature: body.temperature === null || body.temperature === undefined || body.temperature === ''
      ? null
      : clampNumber(body.temperature, 0, 2, 0.9),
    messages: [],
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

  await saveSimulation(sim);
  sendJson(res, 200, { simulation: sim });
}

async function handleDeleteSimulation(req, res, id) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Simulation not found.');
  try {
    await fsp.unlink(simPath(id));
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, 'Simulation not found.');
    throw err;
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

  let userMessage = null;
  if (editMessageId) {
    const index = sim.messages.findIndex((m) => m.id === editMessageId && m.role === 'user');
    if (index === -1) throw new HttpError(404, 'That message cannot be edited.');
    const trimmed = content.trim();
    if (!trimmed) throw new HttpError(400, 'Message is empty.');
    // Editing rewinds the conversation: drop everything after the edited turn.
    sim.messages = sim.messages.slice(0, index + 1);
    sim.messages[index].content = trimmed;
    userMessage = sim.messages[index];
  } else if (retry) {
    while (sim.messages.length > 0 && sim.messages[sim.messages.length - 1].role === 'assistant') {
      sim.messages.pop();
    }
    if (!sim.messages.some((m) => m.role === 'user')) {
      throw new HttpError(400, 'Nothing to regenerate yet.');
    }
  } else {
    const trimmed = content.trim();
    if (!trimmed) throw new HttpError(400, 'Message is empty.');
    userMessage = newMessage('user', trimmed);
    sim.messages.push(userMessage);
  }

  await saveSimulation(sim);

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
  let upstream;
  try {
    upstream = await requestChatStream({
      settings,
      sim,
      keyOverride: body.apiKey,
      signal: controller.signal,
    });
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

  sseWrite(res, { type: 'start', userMessage, model: upstream.model });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  }, 15000);

  let full = '';
  let finished = false;

  try {
    const decoder = new TextDecoder();
    let buffer = '';
    let rawAll = '';

    const isEventStream = (upstream.response.headers.get('content-type') || '').includes('text/event-stream');

    if (!isEventStream) {
      // Some compatible servers ignore `stream: true`. Handle a plain JSON reply.
      const text = await upstream.response.text();
      let parsed = {};
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = {};
      }
      const whole = extractText(parsed) || '';
      if (whole) {
        full += whole;
        if (!clientGone) sseWrite(res, { type: 'delta', text: whole });
      } else {
        throw new Error('The upstream server returned an empty response.');
      }
      finished = true;
    } else {
      const reader = upstream.response.body.getReader();
      while (true) {
        if (clientGone) break;
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;
        rawAll += chunk;

        let sawDone = false;
        let newline;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline).replace(/\r$/, '').trim();
          buffer = buffer.slice(newline + 1);
          if (!line || line.startsWith(':')) continue;
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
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
          if (parsed?.error) {
            throw new Error(parsed.error.message || parsed.error);
          }
          const text = extractText(parsed);
          if (text) {
            full += text;
            if (!clientGone) sseWrite(res, { type: 'delta', text });
          }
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
            const parsed = JSON.parse(data);
            const text = extractText(parsed);
            if (text) {
              full += text;
              if (!clientGone) sseWrite(res, { type: 'delta', text });
            }
          } catch {
            /* ignore trailing garbage */
          }
        }
      }
      if (rawAll.trim() === '') throw new Error('The upstream server sent no data.');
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
    assistantMessage = newMessage('assistant', full);
    sim.messages.push(assistantMessage);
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
      model: upstream.model,
    });
    res.end();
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
// Static files
// ---------------------------------------------------------------------------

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

  if (pathname === '/api/simulations') {
    if (method === 'GET') return handleListSimulations(req, res);
    if (method === 'POST') return handleCreateSimulation(req, res);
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
