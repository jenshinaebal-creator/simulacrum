/* ---------------------------------------------------------------------------
   Simulacrum frontend — hash-routed SPA, streaming chat, two themes.
--------------------------------------------------------------------------- */

(function () {
  'use strict';

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  const THEME_KEY = 'simulacrum-theme';
  const APP_VERSION = '1.1';
  const CHAT_FORMAT = 'simulacrum.chat';
  const CHAT_FORMAT_VERSION = 1;

  const ICONS = {
    spark:
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.5 6.9 6.9 2.5-6.9 2.5L12 21.4l-2.5-6.9L2.6 12l6.9-2.5z"/></svg>',
    user:
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.4"/><path d="M4.8 20c.6-3.4 3.4-5.4 7.2-5.4s6.6 2 7.2 5.4"/></svg>',
    back:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    pencil:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4.2-1 10-10a2.2 2.2 0 00-3.1-3.1l-10 10L4 20z"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4.8h6V7M6.5 7l.8 12.2h9.4L17.5 7M10 11v5M14 11v5"/></svg>',
    plus: '<span class="plus" aria-hidden="true">+</span>',
    clip:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5l-8.2 8.2a5 5 0 01-7.1-7.1L13 4.4a3.4 3.4 0 014.8 4.8l-8.2 8.2a1.8 1.8 0 01-2.5-2.5l7.8-7.8"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 10-2.6 5.9M20 5v6h-6"/></svg>',
    film:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7.5 5v14M16.5 5v14M3 12h18"/></svg>',
    mic:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M9 21h6"/></svg>',
    speaker:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3l4-3.5v12l-4-3.5H4zM15 8.5a5 5 0 010 7M17.5 6a8.5 8.5 0 010 12"/></svg>',
  };

  const FRAME_INTERVAL_MS = 2000;
  const MAX_FRAME_EDGE = 1024;
  const MAX_IMAGE_EDGE = 1568;

  const state = {
    settings: null,
    sim: null,
    streaming: null,
    suggesting: null,
    editingMessageId: null,
    exportingId: null,
    pendingAttachments: [],
    modelCache: null,
    modelError: '',
  };

  let toastTimer = 0;

  // -------------------------------------------------------------------------
  // Utilities
  // -------------------------------------------------------------------------

  function toast(message, kind) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.className = `toast show${kind === 'error' ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.className = 'toast';
    }, kind === 'error' ? 5200 : 2800);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  function relativeTime(iso) {
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const diff = Math.max(0, Date.now() - then);
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function countLabel(n) {
    return `${n} ${n === 1 ? 'message' : 'messages'}`;
  }

  function isNearBottom(el, slack) {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < (slack || 120);
  }

  function scrollToBottom(el, force) {
    if (!el) return;
    if (force || isNearBottom(el)) el.scrollTop = el.scrollHeight;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function api(path, options) {
    const opts = options || {};
    const init = { method: opts.method || 'GET', headers: {} };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const response = await fetch(path, init);
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (!response.ok) {
      throw new Error(data.error || `Request failed (${response.status}).`);
    }
    return data;
  }

  // -------------------------------------------------------------------------
  // Media attachments
  // -------------------------------------------------------------------------

  // Downscales and re-encodes before upload so a phone photo does not reach
  // the model as a 12 MB data URL.
  async function prepareImage(file) {
    if (!file.type || !file.type.startsWith('image/')) {
      throw new Error('Only image files can be attached.');
    }

    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('Could not read that image.');
    }

    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      throw new Error('Could not process that image.');
    }
    // JPEG has no alpha; paint white so transparency does not go black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    if (!blob) throw new Error('Could not process that image.');

    return {
      kind: 'image',
      blob,
      url: URL.createObjectURL(blob),
      name: (file.name || 'image').replace(/\.[^.]+$/, '').slice(0, 200) + '.jpg',
      width,
      height,
    };
  }

  function seekVideo(video, timeMs) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onError);
        resolve(ok);
      };
      const onSeeked = () => finish(true);
      const onError = () => finish(false);
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('error', onError);
      try {
        video.currentTime = Math.max(0, timeMs / 1000);
      } catch {
        finish(false);
      }
      window.setTimeout(() => finish(false), 8000);
    });
  }

  function frameBlob(video, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  }

  // Video is never sent to the model — the original stays local for playback,
  // and frames sampled every couple of seconds go upstream as images.
  async function prepareVideo(file, onProgress) {
    if (!file.type || !file.type.startsWith('video/')) {
      throw new Error('Only video files can be attached here.');
    }
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    await new Promise((resolve, reject) => {
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Could not read that video.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadedmetadata', onMeta);
      video.addEventListener('error', onError);
    });

    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
    const sourceWidth = video.videoWidth || 1280;
    const sourceHeight = video.videoHeight || 720;
    const scale = Math.min(1, MAX_FRAME_EDGE / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const count = durationMs > 0 ? Math.max(2, Math.ceil(durationMs / FRAME_INTERVAL_MS)) : 2;
    const frames = [];
    for (let index = 0; index < count; index += 1) {
      const atMs = durationMs > 0 ? Math.round((durationMs * index) / count) : 0;
      if (onProgress) onProgress(index + 1, count);
      const ok = await seekVideo(video, atMs);
      if (!ok) continue;
      const blob = await frameBlob(video, width, height);
      if (blob) {
        frames.push({ blob, atMs, width, height });
      }
    }

    const poster = frames.length > 0 ? URL.createObjectURL(frames[0].blob) : '';

    return {
      kind: 'video',
      file,
      url,
      posterUrl: poster,
      name: (file.name || 'clip').replace(/\.[^.]+$/, '').slice(0, 200) + '.' + extensionFor(file.type),
      mime: file.type,
      durationMs,
      width: sourceWidth,
      height: sourceHeight,
      frames,
    };
  }

  function extensionFor(mime) {
    switch (mime) {
      case 'video/webm':
        return 'webm';
      case 'video/quicktime':
        return 'mov';
      case 'video/x-m4v':
        return 'm4v';
      case 'video/ogg':
        return 'ogv';
      default:
        return 'mp4';
    }
  }

  function uploadUrl(params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      query.set(key, String(value));
    }
    return `/api/attachments?${query.toString()}`;
  }

  async function postMedia(blob, params) {
    const response = await fetch(uploadUrl(params), {
      method: 'POST',
      headers: { 'Content-Type': blob.type || params.mime || 'application/octet-stream' },
      body: blob,
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (!response.ok) throw new Error(data.error || `Upload failed (${response.status}).`);
    if (!data.attachment) throw new Error('The server did not accept that file.');
    return data.attachment;
  }

  async function uploadPending(item) {
    if (item.kind === 'video') {
      const video = await postMedia(item.file, {
        kind: 'video',
        name: item.name,
        durationMs: item.durationMs,
        width: item.width,
        height: item.height,
      });
      const frames = [];
      for (const frame of item.frames) {
        frames.push(
          await postMedia(frame.blob, {
            kind: 'frame',
            name: item.name,
            parentId: video.id,
            atMs: frame.atMs,
            width: frame.width,
            height: frame.height,
          }),
        );
      }
      return [video, ...frames];
    }
    return [
      await postMedia(item.blob, {
        kind: 'image',
        name: item.name,
        width: item.width,
        height: item.height,
      }),
    ];
  }

  function releasePending(item) {
    URL.revokeObjectURL(item.url);
    if (item.posterUrl) URL.revokeObjectURL(item.posterUrl);
  }

  function clearPendingAttachments() {
    for (const item of state.pendingAttachments) releasePending(item);
    state.pendingAttachments = [];
    renderPendingAttachments();
  }

  function renderPendingAttachments() {
    const strip = $('#attach-strip');
    const composer = $('#composer');
    if (!strip) return;
    const list = state.pendingAttachments;
    strip.hidden = list.length === 0;
    strip.innerHTML = list
      .map((item, index) => {
        const isVideo = item.kind === 'video';
        const preview = isVideo ? item.posterUrl : item.url;
        const badge = isVideo
          ? `<span class="attach-badge">${ICONS.film}${formatDuration(item.durationMs)}</span>`
          : '';
        return `
        <div class="attach-thumb${isVideo ? ' is-video' : ''}">
          ${preview ? `<img src="${preview}" alt="">` : `<span class="attach-placeholder">${ICONS.film}</span>`}
          ${badge}
          <button class="attach-remove" type="button" data-remove="${index}" title="Remove" aria-label="Remove attachment">×</button>
        </div>`;
      })
      .join('');
    if (composer) composer.classList.toggle('has-attachments', list.length > 0);
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.round((ms || 0) / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  // -------------------------------------------------------------------------
  // Chat export
  // -------------------------------------------------------------------------

  function isoToMillis(value) {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : Date.now();
  }

  function simExportPayload(sim) {
    return {
      format: CHAT_FORMAT,
      version: CHAT_FORMAT_VERSION,
      exportedAt: Date.now(),
      app: 'simulacrum-web',
      appVersion: APP_VERSION,
      simulation: {
        title: sim.title || 'Untitled simulation',
        systemPrompt: sim.systemPrompt || '',
        model: sim.model || '',
        temperature: typeof sim.temperature === 'number' ? sim.temperature : null,
        createdAt: isoToMillis(sim.createdAt),
        updatedAt: isoToMillis(sim.updatedAt),
        messages: (sim.messages || []).map((message) => ({
          role: message.role === 'assistant' ? 'assistant' : 'user',
          content: message.content || '',
          createdAt: isoToMillis(message.createdAt),
          ...(Array.isArray(message.attachments) && message.attachments.length > 0
            ? {
                attachments: message.attachments.map((attachment) => ({
                  name: attachment.name || '',
                  mime: attachment.mime || '',
                  width: attachment.width || 0,
                  height: attachment.height || 0,
                })),
              }
            : {}),
        })),
      },
    };
  }

  function exportFileName(title) {
    const slug = String(title || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    return `${slug || 'chat'}.simulacrum.json`;
  }

  function downloadJson(filename, value) {
    const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportSimulation(id) {
    if (!id || state.exportingId) return;
    state.exportingId = id;
    try {
      const data = await api(`/api/simulations/${encodeURIComponent(id)}`);
      const sim = data.simulation;
      downloadJson(exportFileName(sim.title), simExportPayload(sim));
      toast(`Exported “${sim.title}”.`);
    } catch (err) {
      toast(err.message || 'Could not export that chat.', 'error');
    } finally {
      state.exportingId = null;
    }
  }

  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain; charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function markdownFileName(title) {
    return `${exportFileName(title).replace(/\.simulacrum\.json$/, '')}.md`;
  }

  function simMarkdown(sim) {
    const lines = [`# ${sim.title || 'Untitled simulation'}`, ''];
    if (sim.character?.name) lines.push(`**Character:** ${sim.character.name}`, '');
    if (sim.tags?.length) lines.push(`**Tags:** ${sim.tags.join(', ')}`, '');
    for (const message of sim.messages || []) {
      const speaker = message.role === 'assistant'
        ? (sim.character?.name || 'Simulation')
        : 'You';
      lines.push(`### ${speaker}`, '', message.content || '', '');
      for (const attachment of message.attachments || []) {
        if (attachment.kind === 'frame') continue;
        lines.push(`![${attachment.name || 'media'}](${attachment.url})`, '');
      }
    }
    return lines.join('\n');
  }

  function exportMarkdown(sim) {
    if (!sim) return;
    downloadText(markdownFileName(sim.title), simMarkdown(sim), 'text/markdown; charset=utf-8');
    toast('Markdown exported.');
  }

  async function exportBundle(id) {
    if (!id || state.exportingId) return;
    state.exportingId = id;
    try {
      const response = await fetch(`/api/simulations/${encodeURIComponent(id)}/bundle`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not build the bundle.');
      const name = exportFileName(data.simulation.title).replace(/\.simulacrum\.json$/, '.bundle.json');
      downloadJson(name, data);
      toast('Bundle exported with media.');
    } catch (err) {
      toast(err.message || 'Could not export that bundle.', 'error');
    } finally {
      state.exportingId = null;
    }
  }

  // -------------------------------------------------------------------------
  // Simulation context menu
  // -------------------------------------------------------------------------

  let contextSimId = null;
  let contextMenu = null;

  function ensureSimContextMenu() {
    if (contextMenu) return contextMenu;
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.id = 'sim-context-menu';
    contextMenu.setAttribute('role', 'menu');
    contextMenu.hidden = true;
    contextMenu.innerHTML =
      '<button class="context-item" type="button" role="menuitem" data-act="export-sim">Export chat<span class="context-sub">JSON</span></button>' +
      '<button class="context-item" type="button" role="menuitem" data-act="export-md">Export transcript<span class="context-sub">Markdown</span></button>' +
      '<button class="context-item" type="button" role="menuitem" data-act="export-bundle">Export with media<span class="context-sub">Bundle</span></button>';
    document.body.appendChild(contextMenu);
    return contextMenu;
  }

  function closeSimContextMenu() {
    contextSimId = null;
    if (contextMenu) contextMenu.hidden = true;
  }

  function openSimContextMenu(id, x, y) {
    const menu = ensureSimContextMenu();
    contextSimId = id;
    menu.hidden = false;
    menu.style.left = '0px';
    menu.style.top = '0px';
    const rect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    const item = menu.querySelector('[role="menuitem"]');
    if (item) item.focus({ preventScroll: true });
  }

  function wireSimContextMenu() {
    const menu = ensureSimContextMenu();
    menu.addEventListener('click', (event) => {
      const item = event.target.closest('[data-act]');
      if (!item) return;
      const id = contextSimId;
      const action = item.dataset.act;
      closeSimContextMenu();
      if (action === 'export-sim') {
        exportSimulation(id);
        return;
      }
      if (action === 'export-bundle') {
        exportBundle(id);
        return;
      }
      if (action === 'export-md') {
        api(`/api/simulations/${encodeURIComponent(id)}`)
          .then((data) => exportMarkdown(data.simulation))
          .catch((err) => toast(err.message, 'error'));
      }
    });
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (!menu.hidden && !menu.contains(event.target)) closeSimContextMenu();
      },
      true,
    );
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeSimContextMenu();
    });
    window.addEventListener('resize', closeSimContextMenu);
    window.addEventListener('scroll', closeSimContextMenu, true);
  }

  // -------------------------------------------------------------------------
  // Theme
  // -------------------------------------------------------------------------

  function currentTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    const value = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = value;
    try {
      localStorage.setItem(THEME_KEY, value);
    } catch {
      /* storage may be blocked; the toggle still works for this page */
    }
    const toggle = $('#theme-toggle');
    if (toggle) toggle.setAttribute('aria-label', value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    $$('.theme-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeChoice === value);
    });
  }

  function toggleTheme() {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  }

  // -------------------------------------------------------------------------
  // Markdown (escape first, then a small subset: code, bold, italics, quotes, lists)
  // -------------------------------------------------------------------------

  function renderMarkdown(source) {
    const src = String(source == null ? '' : source);
    const codeBlocks = [];

    let text = src.replace(/```([A-Za-z0-9_+-]*)\r?\n?([\s\S]*?)```/g, (match, lang, code) => {
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      const clean = String(code).replace(/\n$/, '');
      codeBlocks.push(`<pre><code${cls}>${escapeHtml(clean)}</code></pre>`);
      return `\u0000B${codeBlocks.length - 1}\u0000`;
    });

    text = escapeHtml(text);
    text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    text = text.replace(/\u0000B(\d+)\u0000/g, (match, index) => codeBlocks[Number(index)] || '');

    const blocks = [];
    for (const rawBlock of text.split(/\n{2,}/)) {
      const block = rawBlock.trim();
      if (!block) continue;
      if (block.startsWith('<pre>')) {
        blocks.push(block);
        continue;
      }
      const lines = block.split('\n');
      if (lines.every((line) => /^&gt;\s?/.test(line))) {
        blocks.push(`<blockquote>${lines.map((line) => line.replace(/^&gt;\s?/, '')).join('<br>')}</blockquote>`);
        continue;
      }
      if (lines.every((line) => /^\s{0,3}-\s+/.test(line))) {
        const items = lines.map((line) => `<li>${line.replace(/^\s{0,3}-\s+/, '')}</li>`).join('');
        blocks.push(`<ul>${items}</ul>`);
        continue;
      }
      if (lines.length === 1 && /^###\s+/.test(block)) {
        blocks.push(`<h4>${block.replace(/^###\s+/, '')}</h4>`);
        continue;
      }
      if (lines.length === 1 && /^##\s+/.test(block)) {
        blocks.push(`<h3>${block.replace(/^##\s+/, '')}</h3>`);
        continue;
      }
      blocks.push(`<p>${lines.join('<br>')}</p>`);
    }
    return blocks.join('\n');
  }

  // -------------------------------------------------------------------------
  // Dialogs
  // -------------------------------------------------------------------------

  function confirmDialog(options) {
    const dialog = $('#confirm-dialog');
    const title = $('#cd-title');
    const text = $('#cd-text');
    const ok = $('#cd-ok');
    const cancel = $('#cd-cancel');
    if (!dialog || !ok || !cancel) return Promise.resolve(window.confirm(options.text || 'Are you sure?'));

    title.textContent = options.title || 'Are you sure?';
    text.textContent = options.text || '';
    ok.textContent = options.okLabel || 'Delete';

    return new Promise((resolve) => {
      const finish = (value) => {
        ok.onclick = null;
        cancel.onclick = null;
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        resolve(value);
      };
      ok.onclick = () => finish(true);
      cancel.onclick = () => finish(false);
      dialog.onclose = () => finish(false);
      dialog.showModal();
    });
  }

  function openNewSimDialog() {
    const dialog = $('#new-sim-dialog');
    const form = $('#new-sim-form');
    if (!dialog || !form) return;
    form.reset();
    const select = $('#ns-preset');
    if (select) select.value = '';
    dialog.showModal();
    const title = $('#ns-title');
    if (title) title.focus();
  }

  function loreRow(entry) {
    const row = document.createElement('div');
    row.className = 'lore-row';
    if (entry && entry.id) row.dataset.id = entry.id;
    row.innerHTML = `
      <div class="lore-head">
        <input class="lore-keys" type="text" placeholder="keys, comma, separated" value="${escapeHtml((entry?.keys || []).join(', '))}">
        <button class="lore-remove" type="button" title="Remove entry" aria-label="Remove entry">×</button>
      </div>
      <textarea class="lore-content" rows="2" placeholder="Lore text">${escapeHtml(entry?.content || '')}</textarea>
      <div class="lore-flags">
        <label><input class="lore-always" type="checkbox" ${entry?.alwaysOn ? 'checked' : ''}> Always on</label>
        <label><input class="lore-enabled" type="checkbox" ${entry && entry.enabled === false ? '' : 'checked'}> Enabled</label>
      </div>`;
    return row;
  }

  function rosterRow(character) {
    const row = document.createElement('div');
    row.className = 'roster-row';
    if (character && character.id) row.dataset.id = character.id;
    row.innerHTML = `
      <input class="roster-name" type="text" placeholder="Name" value="${escapeHtml(character?.name || '')}">
      <input class="roster-desc" type="text" placeholder="One-line description" value="${escapeHtml(character?.description || '')}">
      <button class="roster-remove" type="button" title="Remove character" aria-label="Remove character">×</button>`;
    return row;
  }

  function openSimSettingsDialog() {
    const dialog = $('#sim-settings-dialog');
    const sim = state.sim;
    if (!dialog || !sim) return;

    const set = (selector, value) => {
      const el = $(selector);
      if (el) el.value = value == null ? '' : String(value);
    };

    set('#ss-title', sim.title || '');
    set('#ss-prompt', sim.systemPrompt || '');
    set('#ss-model', sim.model || '');
    set('#ss-temp', sim.temperature == null ? '' : sim.temperature);
    set('#ss-avatar', sim.avatar || '');
    set('#ss-char-name', sim.character?.name || '');
    set('#ss-char-desc', sim.character?.description || '');
    set('#ss-char-personality', sim.character?.personality || '');
    set('#ss-char-scenario', sim.character?.scenario || '');
    set('#ss-char-first', sim.character?.firstMessage || '');
    set('#ss-char-example', sim.character?.exampleDialogue || '');
    set('#ss-user-name', sim.promptConfig?.userName || '');
    set('#ss-author-depth', sim.promptConfig?.authorNoteDepth ?? 4);
    set('#ss-author-note', sim.promptConfig?.authorNote || '');
    set('#ss-post-history', sim.promptConfig?.postHistory || '');
    set('#ss-system-suffix', sim.promptConfig?.systemSuffix || '');
    set('#ss-memory', sim.memory || '');
    set('#ss-summary', sim.contextSummary || '');
    set('#ss-summary-upto', sim.summaryUpTo || 0);
    set('#ss-tags', (sim.tags || []).join(', '));
    set('#ss-folder', sim.folder || '');

    const loreContainer = $('#ss-lorebook');
    if (loreContainer) {
      loreContainer.innerHTML = '';
      for (const entry of sim.lorebook || []) loreContainer.appendChild(loreRow(entry));
    }
    const rosterContainer = $('#ss-characters');
    if (rosterContainer) {
      rosterContainer.innerHTML = '';
      for (const character of sim.characters || []) rosterContainer.appendChild(rosterRow(character));
    }

    dialog.showModal();
  }

  function readLoreEditor() {
    return $$('#ss-lorebook .lore-row')
      .map((row) => ({
        id: row.dataset.id || undefined,
        keys: (row.querySelector('.lore-keys')?.value || '')
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean),
        content: row.querySelector('.lore-content')?.value || '',
        alwaysOn: Boolean(row.querySelector('.lore-always')?.checked),
        enabled: Boolean(row.querySelector('.lore-enabled')?.checked),
      }))
      .filter((entry) => entry.content.trim());
  }

  function readRosterEditor() {
    return $$('#ss-characters .roster-row')
      .map((row) => ({
        id: row.dataset.id || undefined,
        name: (row.querySelector('.roster-name')?.value || '').trim(),
        description: row.querySelector('.roster-desc')?.value || '',
      }))
      .filter((character) => character.name);
  }

  function openEditMessageDialog(message) {
    const dialog = $('#edit-message-dialog');
    const content = $('#em-content');
    if (!dialog || !content || !message) return;
    state.editingMessageId = message.id;
    content.value = message.content || '';
    dialog.showModal();
    content.focus();
    content.setSelectionRange(content.value.length, content.value.length);
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  function setActiveNav(name) {
    $$('.navlink').forEach((link) => {
      link.classList.toggle('active', link.dataset.nav === name);
    });
  }

  function teardownStream() {
    if (state.streaming && state.streaming.controller) {
      state.streaming.controller.abort();
    }
    state.streaming = null;
    if (state.suggesting) {
      state.suggesting.abort();
    }
    state.suggesting = null;
  }

  // -------------------------------------------------------------------------
  // Character cards
  // -------------------------------------------------------------------------

  function normalizeCard(raw) {
    const data = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data : raw;
    const character = {
      name: String(data.name || data.char_name || '').trim().slice(0, 200),
      description: String(data.description || '').slice(0, 20000),
      personality: String(data.personality || '').slice(0, 10000),
      scenario: String(data.scenario || '').slice(0, 10000),
      firstMessage: String(data.first_mes || data.firstMessage || data.greeting || '').slice(0, 20000),
      exampleDialogue: String(data.mes_example || data.example_dialogue || data.exampleDialogue || '').slice(0, 20000),
      creator: String(data.creator || data.created_by || '').slice(0, 200),
      tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t).slice(0, 60)).slice(0, 20) : [],
    };
    const book = data.character_book || data.lorebook;
    const lorebook = [];
    if (book && Array.isArray(book.entries)) {
      for (const entry of book.entries) {
        const content = String(entry.content || entry.text || '').trim();
        if (!content) continue;
        lorebook.push({
          keys: Array.isArray(entry.keys) ? entry.keys.map(String) : [],
          content: content.slice(0, 20000),
          enabled: entry.enabled !== false,
          alwaysOn: entry.constant === true || entry.alwaysOn === true,
        });
      }
    }
    return { character, lorebook };
  }

  function pngTextChunks(buffer) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (buffer.length < 8 || view.getUint32(0) !== 0x89504e47) return [];
    const chunks = [];
    let offset = 8;
    const decoder = new TextDecoder();
    while (offset + 12 <= buffer.length) {
      const length = view.getUint32(offset);
      const type = decoder.decode(buffer.subarray(offset + 4, offset + 8));
      const start = offset + 8;
      if (type === 'tEXt' && start + length <= buffer.length) {
        const data = buffer.subarray(start, start + length);
        const zero = data.indexOf(0);
        if (zero > 0) {
          chunks.push({
            keyword: decoder.decode(data.subarray(0, zero)),
            text: decoder.decode(data.subarray(zero + 1)),
          });
        }
      }
      if (type === 'IEND') break;
      offset = start + length + 4;
    }
    return chunks;
  }

  async function readCharacterCard(file) {
    if (file.type === 'application/json' || /\.json$/i.test(file.name)) {
      const text = await file.text();
      return normalizeCard(JSON.parse(text));
    }
    const buffer = new Uint8Array(await file.arrayBuffer());
    const chunks = pngTextChunks(buffer);
    for (const chunk of chunks) {
      if (chunk.keyword !== 'chara' && chunk.keyword !== 'ccv3') continue;
      try {
        const json = atob(chunk.text.trim());
        return normalizeCard(JSON.parse(json));
      } catch {
        /* keep looking */
      }
    }
    throw new Error('No character card data in that PNG.');
  }

  async function importCharacterCard(file) {
    const { character, lorebook } = await readCharacterCard(file);
    let avatar = '';
    if (file.type === 'image/png') {
      try {
        const stored = await postMedia(file, { kind: 'image', name: 'avatar.png' });
        avatar = stored.url;
      } catch {
        /* avatar is optional */
      }
    }
    const messages = [];
    if (character.firstMessage) {
      messages.push({
        role: 'assistant',
        content: character.firstMessage,
        createdAt: Date.now(),
      });
    }
    const data = await api('/api/simulations', {
      method: 'POST',
      body: {
        title: character.name || 'Imported character',
        systemPrompt: '',
        character,
        lorebook,
        avatar,
        tags: character.tags,
        messages,
      },
    });
    toast(`Imported “${data.simulation.title}”.`);
    location.hash = `#/sim/${data.simulation.id}`;
  }

  // -------------------------------------------------------------------------
  // Home
  // -------------------------------------------------------------------------

  async function renderHome() {
    teardownStream();
    clearPendingAttachments();
    closeSimContextMenu();
    state.sim = null;
    setActiveNav(null);
    const view = $('#view');
    view.className = 'view view-home';
    view.innerHTML = '<div class="page-head"><div><h1 class="page-title">Simulations</h1><p class="page-sub">Loading the shelf…</p></div></div>';

    let simulations = [];
    try {
      const [settings, list] = await Promise.all([api('/api/settings'), api('/api/simulations')]);
      state.settings = settings;
      simulations = list.simulations || [];
    } catch (err) {
      view.innerHTML = `<div class="empty-state"><h2>The server is not answering</h2><p>${escapeHtml(err.message)}</p><button class="btn btn-primary" id="retry-home" type="button">Try again</button></div>`;
      const retry = $('#retry-home');
      if (retry) retry.addEventListener('click', renderHome);
      return;
    }

    const allTags = Array.from(
      new Set(simulations.flatMap((sim) => sim.tags || [])),
    ).sort((a, b) => a.localeCompare(b));

    const cards = simulations
      .map((sim) => {
        const preview = sim.preview || 'No prompt yet.';
        const model = sim.model || (state.settings && state.settings.model) || 'model from settings';
        const haystack = [
          sim.title,
          sim.characterName,
          sim.folder,
          ...(sim.tags || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const tags = (sim.tags || [])
          .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
          .join('');
        return `
          <article class="sim-card" data-id="${sim.id}" data-search="${escapeHtml(haystack)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(sim.title)}">
            ${sim.avatar ? `<img class="sim-card-avatar" src="${escapeHtml(sim.avatar)}" alt="">` : '<span class="sim-card-avatar placeholder">✦</span>'}
            <div class="sim-card-body">
              <h3 class="sim-card-title">${escapeHtml(sim.title)}</h3>
              <p class="sim-card-preview">${escapeHtml(preview)}</p>
              ${tags ? `<div class="sim-card-tags">${tags}</div>` : ''}
              <div class="sim-card-meta">
                <span>${countLabel(sim.messageCount)}</span>
                <span class="dot"></span>
                <span>${escapeHtml(model)}</span>
                ${sim.folder ? `<span class="dot"></span><span class="folder-pill">${escapeHtml(sim.folder)}</span>` : ''}
                <span class="dot"></span>
                <span>${escapeHtml(relativeTime(sim.updatedAt))}</span>
              </div>
            </div>
            <button class="sim-card-delete" type="button" data-delete="${sim.id}" title="Delete simulation" aria-label="Delete ${escapeHtml(sim.title)}">${ICONS.trash}</button>
          </article>`;
      })
      .join('');

    view.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Simulations</h1>
          <p class="page-sub">Worlds you keep. Each one holds its own prompt, its own history, and its own memory of what was said inside it.</p>
        </div>
        <div class="head-actions">
          <button class="btn btn-ghost" id="import-card-button" type="button">Import character card</button>
          <button class="btn btn-primary" id="new-sim-button" type="button">${ICONS.plus} Make new simulation</button>
        </div>
      </div>
      <div class="shelf-tools">
        <input id="shelf-search" type="search" placeholder="Search title, tag, folder…" aria-label="Search simulations">
        <select id="shelf-tag" aria-label="Filter by tag">
          <option value="">All tags</option>
          ${allTags.map((tag) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)}</option>`).join('')}
        </select>
        <span class="shelf-count" id="shelf-count">${simulations.length} worlds</span>
      </div>
      ${
        simulations.length
          ? `<div class="sim-grid" id="sim-grid">${cards}</div>`
          : `<div class="empty-state">
               <h2>Nothing on the shelf yet</h2>
               <p>Every simulation is a separate conversation with its own system prompt, and it keeps the full history. Start one, or import a character card.</p>
               <button class="btn btn-primary" id="empty-new-sim" type="button">${ICONS.plus} Make new simulation</button>
             </div>`
      }
      <input id="card-input" type="file" accept=".json,.png,image/png,application/json" hidden>`;

    const newButton = $('#new-sim-button') || $('#empty-new-sim');
    if (newButton) newButton.addEventListener('click', openNewSimDialog);

    const cardInput = $('#card-input');
    const importButton = $('#import-card-button');
    if (importButton && cardInput) {
      importButton.addEventListener('click', () => cardInput.click());
      cardInput.addEventListener('change', async () => {
        const file = cardInput.files && cardInput.files[0];
        cardInput.value = '';
        if (!file) return;
        importButton.disabled = true;
        importButton.textContent = 'Reading card…';
        try {
          await importCharacterCard(file);
        } catch (err) {
          toast(err.message || 'Could not read that card.', 'error');
        } finally {
          importButton.disabled = false;
          importButton.textContent = 'Import character card';
        }
      });
    }

    const search = $('#shelf-search');
    const tagSelect = $('#shelf-tag');
    const countEl = $('#shelf-count');
    const applyFilter = () => {
      const query = (search?.value || '').trim().toLowerCase();
      const tag = tagSelect?.value || '';
      let shown = 0;
      $$('.sim-card').forEach((card) => {
        const matchesQuery = !query || (card.dataset.search || '').includes(query);
        const matchesTag = !tag || Array.from(card.querySelectorAll('.tag')).some((el) => el.textContent === tag);
        const visible = matchesQuery && matchesTag;
        card.hidden = !visible;
        if (visible) shown += 1;
      });
      if (countEl) countEl.textContent = `${shown} of ${simulations.length} worlds`;
    };
    if (search) search.addEventListener('input', applyFilter);
    if (tagSelect) tagSelect.addEventListener('change', applyFilter);

    const grid = $('#sim-grid');
    if (grid) {
      grid.addEventListener('click', async (event) => {
        const deleteBtn = event.target.closest('[data-delete]');
        if (deleteBtn) {
          event.stopPropagation();
          const id = deleteBtn.dataset.delete;
          const sim = simulations.find((item) => item.id === id);
          const confirmed = await confirmDialog({
            title: 'Delete simulation?',
            text: `“${sim ? sim.title : 'This simulation'}” and its whole history will be removed. This cannot be undone.`,
            okLabel: 'Delete',
          });
          if (!confirmed) return;
          try {
            await api(`/api/simulations/${id}`, { method: 'DELETE' });
            toast('Simulation deleted.');
            renderHome();
          } catch (err) {
            toast(err.message, 'error');
          }
          return;
        }

        const card = event.target.closest('.sim-card');
        if (card) {
          location.hash = `#/sim/${card.dataset.id}`;
        }
      });

      grid.addEventListener('keydown', (event) => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          const card = event.target.closest('.sim-card');
          if (!card) return;
          event.preventDefault();
          const rect = card.getBoundingClientRect();
          openSimContextMenu(card.dataset.id, rect.left + 18, rect.top + 42);
          return;
        }
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.target.closest('[data-delete]')) return;
        const card = event.target.closest('.sim-card');
        if (!card) return;
        event.preventDefault();
        location.hash = `#/sim/${card.dataset.id}`;
      });

      grid.addEventListener('contextmenu', (event) => {
        const card = event.target.closest('.sim-card');
        if (!card || event.target.closest('[data-delete]')) return;
        event.preventDefault();
        openSimContextMenu(card.dataset.id, event.clientX, event.clientY);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Chat rendering helpers
  // -------------------------------------------------------------------------

  function buildMessageElement(msg, options) {
    const opts = options || {};
    const element = document.createElement('div');
    element.className = `msg msg-${msg.role}`;
    if (msg.id) element.dataset.id = msg.id;

    const isAssistant = msg.role === 'assistant';
    const contentHtml = isAssistant
      ? renderMarkdown(msg.content)
      : escapeHtml(msg.content).replace(/\n/g, '<br>');
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const visible = attachments.filter((attachment) => attachment.kind !== 'frame');
    const mediaHtml = visible.length
      ? `<div class="msg-images">${visible
          .map((attachment) =>
            attachment.kind === 'video'
              ? `<video class="msg-video" controls preload="metadata" src="${escapeHtml(attachment.url)}"></video>`
              : `<a class="msg-image" href="${escapeHtml(attachment.url)}" target="_blank" rel="noopener">` +
                `<img src="${escapeHtml(attachment.url)}" alt="${escapeHtml(attachment.name || 'Attached image')}" loading="lazy"></a>`,
          )
          .join('')}</div>`
      : '';

    let actions = '';
    if (!opts.pending) {
      const editAction = isAssistant
        ? ''
        : '<button class="msg-action" type="button" data-act="edit-message">Edit</button>';
      const variants = Array.isArray(msg.variants) ? msg.variants : [];
      const variantNav = variants.length > 1
        ? `<button class="msg-action variant-btn" type="button" data-act="variant-prev" title="Previous take" aria-label="Previous take">‹</button>` +
          `<span class="variant-count">${(msg.variantIndex || 0) + 1}/${variants.length}</span>` +
          `<button class="msg-action variant-btn" type="button" data-act="variant-next" title="Next take" aria-label="Next take">›</button>`
        : '';
      const assistantActions = isAssistant
        ? `<button class="msg-action" type="button" data-act="speak" title="Read aloud">Speak</button>` +
          `<button class="msg-action" type="button" data-act="illustrate" title="Generate an image for this turn">Illustrate</button>`
        : '';
      actions = `<div class="msg-actions">${variantNav}${editAction}${assistantActions}<button class="msg-action" type="button" data-act="branch" title="Branch the chat from here">Branch</button><button class="msg-action" type="button" data-act="copy">Copy</button>${
        opts.retry ? '<button class="msg-action" type="button" data-act="retry">Regenerate</button>' : ''
      }</div>`;
    }

    element.innerHTML = `
      <div class="msg-avatar">${isAssistant ? ICONS.spark : ICONS.user}</div>
      <div class="msg-body">
        <div class="msg-head">
          <div class="msg-name">${isAssistant ? 'Simulation' : 'You'}</div>
          ${actions}
        </div>
        <div class="msg-content">${contentHtml}</div>
        ${mediaHtml}
      </div>`;
    return element;
  }

  function renderMessages() {
    const messagesEl = $('#messages');
    const sim = state.sim;
    if (!messagesEl || !sim) return;
    messagesEl.innerHTML = '';

    if (!sim.messages.length) {
      messagesEl.innerHTML = `
        <div class="chat-empty" id="chat-empty">
          <div class="chat-empty-mark">${ICONS.spark}</div>
          <h2>${escapeHtml(sim.title)}</h2>
          <p>The prompt is set and the bench is clean. Say what your character does or says — or let the simulation open the scene.</p>
          <button class="btn btn-primary" type="button" data-act="begin">Begin the simulation</button>
        </div>`;
      return;
    }

    sim.messages.forEach((msg, index) => {
      const isLast = index === sim.messages.length - 1;
      messagesEl.appendChild(buildMessageElement(msg, { retry: isLast && !state.streaming }));
    });
    scrollToBottom(messagesEl, true);
  }

  function estimateSimTokens(sim) {
    const system = [
      sim.systemPrompt,
      sim.character?.description,
      sim.character?.personality,
      sim.character?.scenario,
      sim.character?.exampleDialogue,
      sim.memory,
      sim.contextSummary,
      sim.promptConfig?.authorNote,
      sim.promptConfig?.postHistory,
      ...(sim.lorebook || []).map((entry) => entry.content),
    ]
      .filter(Boolean)
      .join('\n');
    const body = (sim.messages || []).map((message) => message.content || '').join('\n');
    return Math.ceil((system.length + body.length) / 4);
  }

  function updateChatHeader() {
    const sim = state.sim;
    if (!sim) return;
    const title = $('.chat-title');
    if (title) title.textContent = sim.title;
    const sub = $('.chat-sub');
    if (sub) {
      const model = sim.model || (state.settings && state.settings.model) || 'no model';
      const tokens = estimateSimTokens(sim);
      const limit = (state.settings && state.settings.contextLimit) || 8192;
      const speaker = (sim.characters || []).find((character) => character.id === sim.speakerId);
      sub.textContent = [
        countLabel(sim.messages.length),
        speaker ? speaker.name : model,
        `~${tokens}/${limit} tokens`,
      ].join(' · ');
    }
  }

  function setComposerBusy(busy) {
    const composer = $('#composer');
    const input = $('#composer-input');
    const generate = $('#generate-btn');
    if (composer) composer.classList.toggle('busy', Boolean(busy));
    if (input) input.disabled = Boolean(busy);
    if (generate) generate.disabled = Boolean(busy);
  }

  function attachBusy(busy) {
    const button = $('#attach-btn');
    const input = $('#composer-input');
    if (button) button.disabled = Boolean(busy);
    if (input) input.disabled = Boolean(busy);
  }

  function autoResize(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(200, textarea.scrollHeight)}px`;
  }

  // Asks the model to draft the player's next turn, then drops it in the
  // composer so it can be edited before it is sent.
  async function generateReply() {
    const sim = state.sim;
    const composer = $('#composer');
    const input = $('#composer-input');
    const button = $('#generate-btn');
    if (!sim || !composer || !input || !button || state.streaming || state.suggesting) return;

    const draft = input.value.trim().slice(0, 4000);
    const controller = new AbortController();
    state.suggesting = controller;

    const label = button.querySelector('.btn-label');
    const labelText = label ? label.textContent : '';
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (label) label.textContent = 'Generating…';
    input.readOnly = true;
    composer.classList.add('suggesting');

    try {
      const response = await fetch(`/api/simulations/${sim.id}/suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft ? { draft } : {}),
        signal: controller.signal,
      });
      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
      if (!state.sim || state.sim.id !== sim.id) return;
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (!text) throw new Error('The model returned an empty suggestion.');
      input.value = text;
      autoResize(input);
      input.focus();
      input.setSelectionRange(text.length, text.length);
    } catch (err) {
      if (err.name !== 'AbortError') toast(err.message || 'Could not generate a response.', 'error');
    } finally {
      if (state.suggesting === controller) state.suggesting = null;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (label) label.textContent = labelText;
      input.readOnly = false;
      composer.classList.remove('suggesting');
    }
  }

  // -------------------------------------------------------------------------
  // Chat view
  // -------------------------------------------------------------------------

  // The picker lists whatever the connection reports, plus the chat's current
  // override so a model that vanished from the list is still visible.
  async function loadModelOptions(force) {
    const select = $('#chat-model');
    const sim = state.sim;
    if (!select || !sim) return;

    if (force) state.modelCache = null;
    if (state.modelCache === null) {
      select.disabled = true;
      try {
        const data = await api('/api/models');
        state.modelCache = Array.isArray(data.models) ? data.models : [];
        state.modelError = data.error || '';
      } catch (err) {
        state.modelCache = [];
        state.modelError = err.message || '';
      } finally {
        select.disabled = false;
      }
    }

    const current = sim.model || '';
    const models = state.modelCache.slice();
    if (current && !models.includes(current)) models.unshift(current);
    const fallback = (state.settings && state.settings.model) || 'from Settings';
    select.innerHTML = [
      `<option value="">Default — ${escapeHtml(fallback)}</option>`,
      ...models.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`),
    ].join('');
    select.value = current;
    select.title = state.modelError
      ? `Model list unavailable: ${state.modelError}`
      : 'Model for this chat';
    select.closest('.model-picker')?.classList.toggle('has-error', Boolean(state.modelError));
  }

  async function renderChat(id) {
    teardownStream();
    clearPendingAttachments();
    closeSimContextMenu();
    state.sim = null;
    setActiveNav(null);

    const requestedHash = location.hash || `#/sim/${id}`;
    const view = $('#view');
    view.className = 'view view-chat';
    view.innerHTML = '<div class="chat-empty"><div class="chat-empty-mark">' + ICONS.spark + '</div><p>Opening the world…</p></div>';

    let simulation;
    try {
      const [simData, settings] = await Promise.all([
        api(`/api/simulations/${id}`),
        api('/api/settings').catch(() => state.settings),
      ]);
      simulation = simData.simulation;
      if (settings) state.settings = settings;
    } catch (err) {
      toast(err.message, 'error');
      location.hash = '#/';
      return;
    }

    if (location.hash !== requestedHash) return;

    state.sim = simulation;

    view.innerHTML = `
      <header class="chat-head">
        <a class="chat-back" href="#/" aria-label="Back to simulations">${ICONS.back}</a>
        ${simulation.avatar ? `<img class="chat-avatar" src="${escapeHtml(simulation.avatar)}" alt="">` : ''}
        <div class="chat-heading">
          <h1 class="chat-title"></h1>
          <span class="chat-sub"></span>
        </div>
        <div class="chat-actions">
          <div class="model-picker">
            <select id="chat-model" aria-label="Model for this chat" title="Model for this chat"></select>
            <button class="icon-btn model-refresh" id="refresh-models" type="button" title="Refresh models" aria-label="Refresh models">${ICONS.refresh}</button>
          </div>
          <details class="export-menu">
            <summary class="btn btn-ghost btn-sm" title="Export this chat">Export</summary>
            <div class="export-items">
              <button type="button" data-act="export-json">JSON chat</button>
              <button type="button" data-act="export-markdown">Markdown</button>
              <button type="button" data-act="export-bundle">Bundle with media</button>
            </div>
          </details>
          <button class="btn btn-ghost btn-sm" type="button" data-act="edit" title="Simulation settings">${ICONS.pencil}<span class="btn-label">Settings</span></button>
          <button class="btn btn-ghost btn-sm btn-danger-ghost" type="button" data-act="delete-sim" title="Delete simulation" aria-label="Delete simulation">${ICONS.trash}</button>
        </div>
      </header>
      <div class="messages scroll-thin" id="messages" tabindex="-1"></div>
      <form class="composer" id="composer" autocomplete="off">
        <div class="attach-strip" id="attach-strip" hidden></div>
        <div class="composer-inner">
          <button class="composer-attach" id="attach-btn" type="button" title="Attach images or video" aria-label="Attach images or video">${ICONS.clip}</button>
          <input id="attach-input" type="file" accept="image/*,video/*" multiple hidden>
          <button class="composer-attach" id="mic-btn" type="button" title="Dictate" aria-label="Dictate">${ICONS.mic}</button>
          <textarea id="composer-input" rows="1" placeholder="What do you do or say?" aria-label="Your message"></textarea>
          <button class="btn btn-primary btn-sm send-btn" type="submit">Send</button>
          <button class="btn btn-ghost btn-sm stop-btn" type="button">Stop</button>
        </div>
        <div class="composer-foot">
          <button class="btn btn-ghost btn-sm generate-btn" id="generate-btn" type="button" title="Generate a response for me" aria-label="Generate a response for me">${ICONS.spark}<span class="btn-label">Generate a response for me</span></button>
          ${
            (simulation.characters || []).length
              ? `<select id="speaker-select" class="speaker-select" aria-label="Who replies">
                   <option value="">Narrator / auto</option>
                   ${simulation.characters
                     .map((character) => `<option value="${character.id}">${escapeHtml(character.name)}</option>`)
                     .join('')}
                 </select>`
              : ''
          }
          <div class="composer-hint"><kbd>Enter</kbd> to send &nbsp;·&nbsp; <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</div>
        </div>
      </form>`;

    const speakerSelect = $('#speaker-select');
    if (speakerSelect) speakerSelect.value = simulation.speakerId || '';

    updateChatHeader();
    renderMessages();
    wireChat();
  }

  function wireChat() {
    const view = $('#view');
    const messagesEl = $('#messages');
    const form = $('#composer');
    const input = $('#composer-input');

    view.querySelector('.chat-actions').addEventListener('click', async (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const action = button.dataset.act;
      if (action === 'export-json') {
        if (state.sim) exportSimulation(state.sim.id);
        return;
      }
      if (action === 'export-markdown') {
        if (state.sim) exportMarkdown(state.sim);
        return;
      }
      if (action === 'export-bundle') {
        if (state.sim) exportBundle(state.sim.id);
        return;
      }
      if (action === 'edit') {
        openSimSettingsDialog();
        return;
      }
      if (action === 'delete-sim') {
        const sim = state.sim;
        if (!sim) return;
        const confirmed = await confirmDialog({
          title: 'Delete simulation?',
          text: `“${sim.title}” and its whole history will be removed. This cannot be undone.`,
          okLabel: 'Delete',
        });
        if (!confirmed) return;
        try {
          await api(`/api/simulations/${sim.id}`, { method: 'DELETE' });
          toast('Simulation deleted.');
          location.hash = '#/';
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    messagesEl.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const action = button.dataset.act;

      if (action === 'begin') {
        sendMessage({ content: 'Begin the simulation.' });
        return;
      }
      if (action === 'retry') {
        if (state.streaming) return;
        sendMessage({ retry: true });
        return;
      }
      if (action === 'edit-message') {
        if (state.streaming) return;
        const node = button.closest('.msg');
        const sim = state.sim;
        const msg = node && sim ? sim.messages.find((item) => item.id === node.dataset.id) : null;
        if (!msg || msg.role !== 'user') return;
        openEditMessageDialog(msg);
        return;
      }
      if (action === 'copy') {
        const node = button.closest('.msg');
        const sim = state.sim;
        if (!node || !sim) return;
        const msg = sim.messages.find((item) => item.id === node.dataset.id);
        if (!msg) return;
        try {
          await navigator.clipboard.writeText(msg.content);
          toast('Copied.');
        } catch {
          toast('Could not reach the clipboard.', 'error');
        }
        return;
      }
      if (action === 'speak') {
        const node = button.closest('.msg');
        const sim = state.sim;
        if (!node || !sim || !('speechSynthesis' in window)) {
          toast('This browser has no speech synthesis.', 'error');
          return;
        }
        const msg = sim.messages.find((item) => item.id === node.dataset.id);
        if (!msg) return;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(msg.content));
        return;
      }
      if (action === 'illustrate') {
        const node = button.closest('.msg');
        const sim = state.sim;
        if (!node || !sim) return;
        const msg = sim.messages.find((item) => item.id === node.dataset.id);
        if (!msg) return;
        button.disabled = true;
        button.textContent = 'Painting…';
        try {
          const data = await api(`/api/simulations/${sim.id}/illustrate`, {
            method: 'POST',
            body: { messageId: msg.id },
          });
          if (!state.sim || state.sim.id !== sim.id) return;
          state.sim = data.simulation;
          renderMessages();
          updateChatHeader();
          toast('Illustration added.');
        } catch (err) {
          toast(err.message || 'Could not generate an image.', 'error');
          button.disabled = false;
          button.textContent = 'Illustrate';
        }
        return;
      }
      if (action === 'branch') {
        const node = button.closest('.msg');
        const sim = state.sim;
        if (!node || !sim) return;
        try {
          const data = await api(`/api/simulations/${sim.id}/branch`, {
            method: 'POST',
            body: { messageId: node.dataset.id },
          });
          toast('Branch created.');
          location.hash = `#/sim/${data.simulation.id}`;
        } catch (err) {
          toast(err.message || 'Could not branch.', 'error');
        }
        return;
      }
      if (action === 'variant-prev' || action === 'variant-next') {
        const node = button.closest('.msg');
        const sim = state.sim;
        if (!node || !sim) return;
        const msg = sim.messages.find((item) => item.id === node.dataset.id);
        if (!msg || !Array.isArray(msg.variants) || msg.variants.length < 2) return;
        const current = msg.variantIndex || 0;
        const next = action === 'variant-prev'
          ? (current - 1 + msg.variants.length) % msg.variants.length
          : (current + 1) % msg.variants.length;
        try {
          const data = await api(`/api/simulations/${sim.id}/messages/${msg.id}/variant`, {
            method: 'POST',
            body: { index: next },
          });
          if (!state.sim || state.sim.id !== sim.id) return;
          state.sim = data.simulation;
          renderMessages();
        } catch (err) {
          toast(err.message || 'Could not switch takes.', 'error');
        }
        return;
      }
    });

    messagesEl.addEventListener('scroll', () => {
      const stick = isNearBottom(messagesEl);
      const composer = $('#composer');
      if (composer) composer.dataset.pinned = stick ? '1' : '0';
    });

    const attachButton = $('#attach-btn');
    const attachInput = $('#attach-input');
    const attachStrip = $('#attach-strip');
    if (attachButton && attachInput) {
      attachButton.addEventListener('click', () => attachInput.click());
      attachInput.addEventListener('change', async () => {
        const files = Array.from(attachInput.files || []);
        attachInput.value = '';
        if (!files.length) return;
        attachButton.classList.add('uploading');
        try {
          for (const file of files) {
            try {
              if (file.type && file.type.startsWith('video/')) {
                const prepared = await prepareVideo(file, (done, total) => {
                  attachButton.title = `Sampling frames ${done}/${total}…`;
                });
                attachButton.title = 'Attach images or video';
                state.pendingAttachments.push(prepared);
              } else {
                const prepared = await prepareImage(file);
                state.pendingAttachments.push(prepared);
              }
              renderPendingAttachments();
            } catch (err) {
              attachButton.title = 'Attach images or video';
              toast(err.message || 'Could not attach that file.', 'error');
            }
          }
        } finally {
          attachButton.classList.remove('uploading');
          attachButton.title = 'Attach images or video';
        }
      });
    }
    if (attachStrip) {
      attachStrip.addEventListener('click', (event) => {
        const button = event.target.closest('[data-remove]');
        if (!button) return;
        const index = Number(button.dataset.remove);
        const [removed] = state.pendingAttachments.splice(index, 1);
        if (removed) releasePending(removed);
        renderPendingAttachments();
      });
    }

    const modelSelect = $('#chat-model');
    if (modelSelect) {
      modelSelect.addEventListener('change', async () => {
        const sim = state.sim;
        if (!sim) return;
        const value = modelSelect.value;
        try {
          const data = await api(`/api/simulations/${sim.id}`, {
            method: 'PATCH',
            body: { model: value },
          });
          state.sim = data.simulation;
          updateChatHeader();
          toast(value ? `Model: ${value}` : 'Using the model from Settings.');
        } catch (err) {
          toast(err.message, 'error');
          loadModelOptions();
        }
      });
      loadModelOptions();
    }
    const refreshModels = $('#refresh-models');
    if (refreshModels) {
      refreshModels.addEventListener('click', () => loadModelOptions(true));
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value;
      const hasMedia = state.pendingAttachments.length > 0;
      if ((!value.trim() && !hasMedia) || state.streaming || state.suggesting) return;
      input.value = '';
      autoResize(input);
      sendMessage({ content: value, attachments: true });
    });

    const generate = $('#generate-btn');
    if (generate) generate.addEventListener('click', generateReply);

    const speakerSelect = $('#speaker-select');
    if (speakerSelect) {
      speakerSelect.addEventListener('change', async () => {
        const sim = state.sim;
        if (!sim) return;
        try {
          const data = await api(`/api/simulations/${sim.id}`, {
            method: 'PATCH',
            body: { speakerId: speakerSelect.value },
          });
          state.sim = data.simulation;
          updateChatHeader();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const micButton = $('#mic-btn');
    if (micButton) {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Recognition) {
        micButton.hidden = true;
      } else {
        let recognition = null;
        micButton.addEventListener('click', () => {
          if (recognition) {
            recognition.stop();
            recognition = null;
            micButton.classList.remove('recording');
            return;
          }
          recognition = new Recognition();
          recognition.lang = navigator.language || 'en-US';
          recognition.interimResults = false;
          recognition.onresult = (event) => {
            const text = Array.from(event.results)
              .map((result) => result[0].transcript)
              .join(' ');
            input.value = `${input.value}${input.value ? ' ' : ''}${text}`;
            autoResize(input);
          };
          recognition.onend = () => {
            recognition = null;
            micButton.classList.remove('recording');
          };
          recognition.onerror = () => {
            recognition = null;
            micButton.classList.remove('recording');
          };
          recognition.start();
          micButton.classList.add('recording');
        });
      }
    }

    input.addEventListener('input', () => autoResize(input));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });

    const stop = view.querySelector('.stop-btn');
    if (stop) {
      stop.addEventListener('click', () => {
        if (!state.streaming) return;
        state.streaming.aborted = true;
        state.streaming.controller.abort();
      });
    }

    autoResize(input);
    renderPendingAttachments();
    if (window.matchMedia('(pointer: fine)').matches) input.focus();
  }

  // -------------------------------------------------------------------------
  // Streaming
  // -------------------------------------------------------------------------

  async function sendMessage(options) {
    const opts = options || {};
    const sim = state.sim;
    const messagesEl = $('#messages');
    if (!sim || state.streaming || !messagesEl) return;

    const retry = opts.retry === true;
    const editMessageId = typeof opts.editMessageId === 'string' ? opts.editMessageId : '';
    const routeAtStart = location.hash;
    let uploadedAttachments = [];

    if (editMessageId) {
      const index = sim.messages.findIndex((m) => m.id === editMessageId && m.role === 'user');
      if (index === -1) return;
      const content = String(opts.content || '').trim();
      if (!content) return;
      sim.messages = sim.messages.slice(0, index + 1);
      sim.messages[index].content = content;
      renderMessages();
    } else if (retry) {
      const last = sim.messages[sim.messages.length - 1];
      if (!last) return;
      if (last.role === 'assistant') {
        sim.messages.pop();
        const node = messagesEl.querySelector(`.msg[data-id="${last.id}"]`);
        if (node) node.remove();
      }
    } else {
      const content = String(opts.content || '').trim();
      const queued = state.pendingAttachments.slice();
      if (!content && queued.length === 0) return;

      if (queued.length > 0) {
        attachBusy(true);
        try {
          for (const item of queued) {
            const uploaded = await uploadPending(item);
            uploadedAttachments.push(...uploaded);
          }
        } catch (err) {
          toast(err.message || 'Could not upload that attachment.', 'error');
          return;
        } finally {
          attachBusy(false);
        }
        if (location.hash !== routeAtStart) return;
        clearPendingAttachments();
      }

      messagesEl.querySelector('#chat-empty')?.remove();

      const pending = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        content,
        createdAt: new Date().toISOString(),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
      };
      sim.messages.push(pending);
      messagesEl.appendChild(buildMessageElement(pending));
      scrollToBottom(messagesEl, true);
    }

    messagesEl.querySelectorAll('[data-act="retry"]').forEach((button) => button.remove());

    const placeholder = buildMessageElement({ role: 'assistant', content: '' }, { pending: true });
    placeholder.querySelector('.msg-content').innerHTML =
      '<span class="typing"><span></span><span></span><span></span></span>';
    messagesEl.appendChild(placeholder);
    scrollToBottom(messagesEl, true);

    const streaming = {
      controller: new AbortController(),
      placeholder,
      full: '',
      frame: 0,
      aborted: false,
      errored: false,
    };
    state.streaming = streaming;
    setComposerBusy(true);
    updateChatHeader();

    const stick = () => {
      const composer = $('#composer');
      return !composer || composer.dataset.pinned !== '0';
    };

    const toolLabel = (tool) => {
      if (!tool) return '';
      if (tool.name === 'web_search') {
        return tool.target ? `Searching the web — ${tool.target}…` : 'Searching the web…';
      }
      if (tool.name === 'fetch_page') {
        return tool.target ? `Reading ${tool.target}…` : 'Reading a page…';
      }
      return `Running ${tool.name}…`;
    };

    const paint = () => {
      streaming.frame = 0;
      if (!streaming.placeholder.isConnected) return;
      const content = streaming.placeholder.querySelector('.msg-content');
      if (!content) return;
      const status = streaming.tool
        ? `<div class="tool-status"><span class="spinner"></span>${escapeHtml(toolLabel(streaming.tool))}</div>`
        : '';
      content.innerHTML = `${renderMarkdown(streaming.full)}<span class="cursor-blink"></span>${status}`;
      if (stick()) scrollToBottom(messagesEl);
    };

    const handleEvent = (event) => {
      if (!event || typeof event !== 'object') return;

      if (event.type === 'start' && event.userMessage) {
        const last = sim.messages[sim.messages.length - 1];
        if (last && last.role === 'user') {
          const node = messagesEl.querySelector(`.msg[data-id="${last.id}"]`);
          if (node) node.dataset.id = event.userMessage.id;
          last.id = event.userMessage.id;
          if (event.userMessage.createdAt) last.createdAt = event.userMessage.createdAt;
        }
      }

      if (event.type === 'tool') {
        if (event.status === 'running') {
          streaming.tool = { name: event.name || 'tool', target: event.target || '' };
        } else {
          streaming.tool = null;
          if (event.status === 'error') {
            toast(event.message || 'A web tool failed.', 'error');
          }
        }
        if (!streaming.frame) streaming.frame = requestAnimationFrame(paint);
      }

      if (event.type === 'delta' && typeof event.text === 'string') {
        streaming.full += event.text;
        if (!streaming.frame) streaming.frame = requestAnimationFrame(paint);
      }

      if (event.type === 'error') {
        streaming.errored = true;
        toast(event.message || 'The stream failed.', 'error');
      }

      if (event.type === 'done') {
        streaming.clean = true;
        if (event.message && typeof event.message.content === 'string') {
          const existing = sim.messages.find((item) => item.id === event.message.id);
          if (!existing) sim.messages.push(event.message);
          const finalNode = buildMessageElement(
            {
              role: 'assistant',
              content: event.message.content,
              id: event.message.id,
              variants: event.message.variants,
              variantIndex: event.message.variantIndex,
            },
            { retry: true },
          );
          if (streaming.placeholder.isConnected) {
            streaming.placeholder.replaceWith(finalNode);
          }
          streaming.full = event.message.content;
        } else {
          streaming.placeholder.remove();
          if (!streaming.errored) toast('The model returned an empty reply.', 'error');
        }
        updateChatHeader();
        if (stick()) scrollToBottom(messagesEl, true);
      }
    };

    const requestBody = editMessageId
      ? { editMessageId, content: opts.content }
      : retry
        ? { retry: true }
        : { content: opts.content, ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}) };

    let clean = false;
    try {
      const response = await fetch(`/api/simulations/${sim.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: streaming.controller.signal,
      });

      if (!response.ok) {
        let message = `Request failed (${response.status}).`;
        try {
          const payload = await response.json();
          if (payload && payload.error) message = payload.error;
        } catch {
          /* keep the status message */
        }
        throw new Error(message);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let separator;
        while ((separator = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, separator);
          buffer = buffer.slice(separator + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (!raw) continue;
            try {
              handleEvent(JSON.parse(raw));
            } catch {
              /* ignore malformed frames */
            }
          }
        }
      }
      clean = true;
    } catch (err) {
      if (err.name === 'AbortError') {
        streaming.aborted = true;
      } else {
        streaming.errored = true;
        toast(err.message || 'The stream failed.', 'error');
        streaming.placeholder?.remove();
      }
    } finally {
      if (streaming.frame) cancelAnimationFrame(streaming.frame);
      state.streaming = null;
      setComposerBusy(false);
      updateChatHeader();

      const input = $('#composer-input');
      if (input && location.hash === routeAtStart && window.matchMedia('(pointer: fine)').matches) {
        input.focus();
      }

      if (streaming.aborted) await delay(350);
      if (!clean) {
        if (location.hash === routeAtStart && state.sim && state.sim.id === sim.id) {
          await resyncSimulation();
        }
      }
    }
  }

  async function resyncSimulation() {
    const sim = state.sim;
    if (!sim) return;
    try {
      const data = await api(`/api/simulations/${sim.id}`);
      if (!state.sim || state.sim.id !== sim.id) return;
      state.sim = data.simulation;
      renderMessages();
      updateChatHeader();
    } catch {
      /* the stream already told the user what went wrong */
    }
  }

  // -------------------------------------------------------------------------
  // Settings view
  // -------------------------------------------------------------------------

  async function renderSettings() {
    teardownStream();
    closeSimContextMenu();
    state.sim = null;
    setActiveNav('settings');

    const view = $('#view');
    view.className = 'view view-settings';

    let settings;
    try {
      settings = await api('/api/settings');
      state.settings = settings;
    } catch (err) {
      view.innerHTML = `<div class="empty-state"><h2>Could not load settings</h2><p>${escapeHtml(err.message)}</p></div>`;
      return;
    }

    const theme = currentTheme();
    const keyBadge = settings.hasKey
      ? `<span class="key-state" id="key-state"><span class="pulse"></span>Key saved ${escapeHtml(settings.keyMask)}</span>`
      : '<span class="key-state empty" id="key-state"><span class="pulse"></span>No key saved</span>';

    view.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Settings</h1>
          <p class="page-sub">One connection, used by every simulation. The key stays on this machine, in the server's data folder.</p>
        </div>
      </div>

      <form id="settings-form">
        <section class="settings-card">
          <h2>Connection</h2>
          <p class="card-sub">Point this at OpenAI or any server that speaks the OpenAI chat completions API — Ollama, LM Studio, vLLM, llama.cpp, a proxy.</p>

          <div class="field">
            <label for="set-base-url">Base URL</label>
            <input id="set-base-url" type="url" spellcheck="false" placeholder="https://api.openai.com/v1" value="${escapeHtml(settings.baseUrl)}">
            <p class="hint">The part before <code>/chat/completions</code>. Example: <code>http://127.0.0.1:11434/v1</code></p>
          </div>

          <div class="field">
            <label for="set-key">API key ${keyBadge}</label>
            <div class="input-row">
              <input id="set-key" type="password" spellcheck="false" autocomplete="off" placeholder="${settings.hasKey ? 'Leave blank to keep the saved key' : 'sk-…'}">
              <button class="btn btn-ghost" type="button" id="toggle-key">Show</button>
              ${settings.hasKey ? '<button class="btn btn-ghost" type="button" id="clear-key">Remove key</button>' : ''}
            </div>
            <p class="hint">Stored server-side in <code>data/settings.json</code> and only sent to the base URL above. Local servers such as Ollama usually ignore it.</p>
          </div>

          <div class="field">
            <label for="set-model">Default model</label>
            <div class="input-row">
              <input id="set-model" type="text" spellcheck="false" list="model-list" placeholder="gpt-4o-mini" value="${escapeHtml(settings.model)}">
              <button class="btn btn-ghost" type="button" id="load-models">Load models</button>
            </div>
            <datalist id="model-list"></datalist>
            <p class="hint">Used unless a simulation overrides it. “Load models” asks the server what it has.</p>
          </div>
        </section>

        <section class="settings-card">
          <h2>Defaults</h2>
          <p class="card-sub">Applied to new messages. A simulation can override the temperature, and a simulation with no model override uses the default above.</p>

          <div class="advanced-grid" style="margin-top:0">
            <div class="field">
              <label for="set-temp">Temperature</label>
              <input id="set-temp" type="number" min="0" max="2" step="0.05" value="${settings.temperature}">
              <p class="hint">0 is strict, 2 is wild. Roleplay usually lives between 0.7 and 1.1.</p>
            </div>
            <div class="field">
              <label for="set-max">Max tokens per reply</label>
              <input id="set-max" type="number" min="0" max="32768" step="1" value="${settings.maxTokens}">
              <p class="hint">0 lets the server decide.</p>
            </div>
            <div class="field">
              <label for="set-user-name">Your name ({{user}})</label>
              <input id="set-user-name" type="text" value="${escapeHtml(settings.userName || 'You')}">
            </div>
            <div class="field">
              <label for="set-context-limit">Context budget (tokens)</label>
              <input id="set-context-limit" type="number" min="512" step="256" value="${settings.contextLimit || 8192}">
              <p class="hint">Used for the meter in the chat header. Summaries keep the real context small.</p>
            </div>
          </div>

          <div class="form-actions">
            <button class="btn btn-primary" type="submit" id="save-settings">Save settings</button>
            <button class="btn btn-ghost" type="button" id="test-connection">Test connection</button>
            <span class="form-status" id="settings-status"></span>
          </div>
        </section>

        <section class="settings-card">
          <h2>Web search</h2>
          <p class="card-sub">Lets the model search the public web and read pages while it answers. Needs a model that supports tool calling. Off by default.</p>

          <label class="check-row">
            <input id="set-search-enabled" type="checkbox" ${settings.searchEnabled ? 'checked' : ''}>
            <span>Let the model search the web</span>
          </label>

          <div class="field">
            <label for="set-search-provider">Provider</label>
            <select id="set-search-provider">
              <option value="duckduckgo" ${settings.searchProvider !== 'searxng' ? 'selected' : ''}>DuckDuckGo (no key)</option>
              <option value="searxng" ${settings.searchProvider === 'searxng' ? 'selected' : ''}>SearXNG instance</option>
            </select>
            <p class="hint">DuckDuckGo works out of the box. SearXNG needs a JSON-enabled instance URL.</p>
          </div>

          <div class="field" id="search-base-field" ${settings.searchProvider === 'searxng' ? '' : 'hidden'}>
            <label for="set-search-base">SearXNG base URL</label>
            <input id="set-search-base" type="url" spellcheck="false" placeholder="https://searx.example.com" value="${escapeHtml(settings.searchBaseUrl || '')}">
            <p class="hint">The part before <code>/search</code>. The instance must allow <code>format=json</code>.</p>
          </div>
        </section>

        <section class="settings-card">
          <h2>Image generation</h2>
          <p class="card-sub">An OpenAI-compatible <code>/images/generations</code> endpoint. The Illustrate button on any reply uses it.</p>

          <div class="field">
            <label for="set-image-url">Image base URL</label>
            <input id="set-image-url" type="url" spellcheck="false" placeholder="https://api.openai.com/v1" value="${escapeHtml(settings.imageBaseUrl || '')}">
            <p class="hint">Leave empty to disable Illustrate. The part before <code>/images/generations</code>.</p>
          </div>

          <div class="field">
            <label for="set-image-key">Image API key ${settings.hasImageKey ? '<span class="key-state"><span class="pulse"></span>saved</span>' : ''}</label>
            <input id="set-image-key" type="password" spellcheck="false" autocomplete="off" placeholder="${settings.hasImageKey ? 'Leave blank to keep the saved key' : 'Uses the chat key if empty'}">
          </div>

          <div class="advanced-grid">
            <div class="field">
              <label for="set-image-model">Image model</label>
              <input id="set-image-model" type="text" spellcheck="false" value="${escapeHtml(settings.imageModel || 'gpt-image-1')}">
            </div>
            <div class="field">
              <label for="set-image-size">Size</label>
              <input id="set-image-size" type="text" spellcheck="false" value="${escapeHtml(settings.imageSize || '1024x1024')}">
            </div>
          </div>
        </section>

        <section class="settings-card">
          <h2>Appearance</h2>
          <p class="card-sub">Two benches. Same work.</p>
          <div class="theme-options">
            <button class="theme-option ${theme === 'light' ? 'active' : ''}" type="button" data-theme-choice="light">
              <span class="theme-name">White</span>
              <span class="theme-swatch light"></span>
            </button>
            <button class="theme-option ${theme === 'dark' ? 'active' : ''}" type="button" data-theme-choice="dark">
              <span class="theme-name">Dark</span>
              <span class="theme-swatch dark"></span>
            </button>
          </div>
        </section>
      </form>`;

    wireSettings(settings);
  }

  function setStatus(message, kind) {
    const status = $('#settings-status');
    if (!status) return;
    status.className = 'form-status';
    if (kind) status.classList.add(kind);
    if (kind === 'loading') {
      status.innerHTML = `<span class="spinner"></span>${escapeHtml(message)}`;
    } else {
      status.textContent = message || '';
    }
  }

  function readSettingsForm() {
    const baseUrl = ($('#set-base-url').value || '').trim();
    const model = ($('#set-model').value || '').trim();
    const temperature = Number.parseFloat($('#set-temp').value);
    const maxTokens = Number.parseInt($('#set-max').value, 10);
    const apiKey = ($('#set-key').value || '').trim();

    if (!baseUrl) throw new Error('Base URL cannot be empty.');
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Base URL must start with http:// or https://');
    if (!model) throw new Error('Model name cannot be empty.');
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw new Error('Temperature must be between 0 and 2.');
    }
    if (!Number.isFinite(maxTokens) || maxTokens < 0 || maxTokens > 32768) {
      throw new Error('Max tokens must be between 0 and 32768.');
    }

    const payload = { baseUrl, model, temperature, maxTokens };
    if (apiKey) payload.apiKey = apiKey;

    payload.searchEnabled = Boolean($('#set-search-enabled')?.checked);
    payload.searchProvider = $('#set-search-provider')?.value === 'searxng' ? 'searxng' : 'duckduckgo';
    payload.searchBaseUrl = ($('#set-search-base')?.value || '').trim();
    payload.userName = ($('#set-user-name')?.value || '').trim() || 'You';
    const contextLimit = Number.parseInt($('#set-context-limit')?.value || '', 10);
    if (Number.isFinite(contextLimit) && contextLimit >= 512) payload.contextLimit = contextLimit;
    payload.imageBaseUrl = ($('#set-image-url')?.value || '').trim();
    payload.imageModel = ($('#set-image-model')?.value || '').trim();
    payload.imageSize = ($('#set-image-size')?.value || '').trim();
    const imageKey = ($('#set-image-key')?.value || '').trim();
    if (imageKey) payload.imageApiKey = imageKey;

    return payload;
  }

  function wireSettings(settings) {
    const form = $('#settings-form');
    if (!form) return;

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      let payload;
      try {
        payload = readSettingsForm();
      } catch (err) {
        setStatus(err.message, 'err');
        return;
      }

      const button = $('#save-settings');
      button.disabled = true;
      setStatus('Saving…', 'loading');
      try {
        const saved = await api('/api/settings', { method: 'PUT', body: payload });
        state.settings = saved;
        $('#set-key').value = '';
        const badge = $('#key-state');
        if (badge) {
          badge.outerHTML = saved.hasKey
            ? `<span class="key-state" id="key-state"><span class="pulse"></span>Key saved ${escapeHtml(saved.keyMask)}</span>`
            : '<span class="key-state empty" id="key-state"><span class="pulse"></span>No key saved</span>';
        }
        setStatus('Saved.', 'ok');
        toast('Settings saved.');
        setTimeout(() => {
          if ($('#settings-status') && $('#settings-status').textContent === 'Saved.') setStatus('');
        }, 2600);
      } catch (err) {
        setStatus(err.message, 'err');
      } finally {
        button.disabled = false;
      }
    });

    const toggleKey = $('#toggle-key');
    if (toggleKey) {
      toggleKey.addEventListener('click', () => {
        const input = $('#set-key');
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        toggleKey.textContent = showing ? 'Show' : 'Hide';
      });
    }

    const clearKey = $('#clear-key');
    if (clearKey) {
      clearKey.addEventListener('click', async () => {
        const confirmed = await confirmDialog({
          title: 'Remove the saved API key?',
          text: 'Simulations will stop working against servers that require authentication until a new key is saved.',
          okLabel: 'Remove key',
        });
        if (!confirmed) return;
        try {
          const saved = await api('/api/settings', { method: 'PUT', body: { clearKey: true } });
          state.settings = saved;
          toast('API key removed.');
          renderSettings();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const loadModels = $('#load-models');
    if (loadModels) {
      loadModels.addEventListener('click', async () => {
        loadModels.disabled = true;
        setStatus('Asking the server for its models…', 'loading');
        try {
          const baseUrl = ($('#set-base-url').value || '').trim();
          const apiKey = ($('#set-key').value || '').trim();
          const result = await api('/api/test', { method: 'POST', body: { baseUrl, apiKey } });
          if (!result.ok) {
            setStatus(result.error || 'Connection failed.', 'err');
            return;
          }
          const datalist = $('#model-list');
          datalist.innerHTML = (result.models || []).map((model) => `<option value="${escapeHtml(model)}"></option>`).join('');
          setStatus(`Connected — ${result.models.length} models found.`, 'ok');
        } catch (err) {
          setStatus(err.message, 'err');
        } finally {
          loadModels.disabled = false;
        }
      });
    }

    const test = $('#test-connection');
    if (test) {
      test.addEventListener('click', async () => {
        test.disabled = true;
        setStatus('Testing…', 'loading');
        try {
          const result = await api('/api/test', {
            method: 'POST',
            body: {
              baseUrl: ($('#set-base-url').value || '').trim(),
              apiKey: ($('#set-key').value || '').trim(),
            },
          });
          if (result.ok) {
            const datalist = $('#model-list');
            datalist.innerHTML = (result.models || []).map((model) => `<option value="${escapeHtml(model)}"></option>`).join('');
            setStatus(`Connection OK — ${result.models.length} models available.`, 'ok');
          } else {
            setStatus(result.error || 'Connection failed.', 'err');
          }
        } catch (err) {
          setStatus(err.message, 'err');
        } finally {
          test.disabled = false;
        }
      });
    }

    $$('.theme-option').forEach((button) => {
      button.addEventListener('click', () => {
        applyTheme(button.dataset.themeChoice);
      });
    });

    const provider = $('#set-search-provider');
    if (provider) {
      provider.addEventListener('change', () => {
        const field = $('#search-base-field');
        if (field) field.hidden = provider.value !== 'searxng';
      });
    }
  }

  // -------------------------------------------------------------------------
  // Dialog wiring
  // -------------------------------------------------------------------------

  function wireDialogs() {
    $$('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    $$('[data-close-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        button.closest('dialog')?.close();
      });
    });

    const presetSelect = $('#ns-preset');
    if (presetSelect) {
      for (const preset of window.SIM_PRESETS || []) {
        const option = document.createElement('option');
        option.value = preset.id;
        option.textContent = preset.name;
        presetSelect.appendChild(option);
      }
      presetSelect.addEventListener('change', () => {
        const preset = (window.SIM_PRESETS || []).find((item) => item.id === presetSelect.value);
        if (!preset) return;
        const prompt = $('#ns-prompt');
        const title = $('#ns-title');
        if (prompt) prompt.value = preset.prompt;
        if (title && !title.value.trim()) title.value = preset.name;
      });
    }

    const newForm = $('#new-sim-form');
    if (newForm) {
      newForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const title = ($('#ns-title').value || '').trim();
        const systemPrompt = $('#ns-prompt').value || '';
        const model = ($('#ns-model').value || '').trim();
        const tempRaw = ($('#ns-temp').value || '').trim();

        let temperature = null;
        if (tempRaw !== '') {
          temperature = Number.parseFloat(tempRaw);
          if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
            toast('Temperature must be between 0 and 2.', 'error');
            return;
          }
        }

        const button = $('#ns-create');
        const original = button.textContent;
        button.disabled = true;
        button.innerHTML = '<span class="spinner-inline"></span> Creating…';
        try {
          const data = await api('/api/simulations', {
            method: 'POST',
            body: { title, systemPrompt, model, temperature },
          });
          newForm.reset();
          $('#new-sim-dialog').close();
          toast('Simulation created.');
          location.hash = `#/sim/${data.simulation.id}`;
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          button.disabled = false;
          button.textContent = original || 'Create simulation';
        }
      });
    }

    const editForm = $('#edit-message-form');
    if (editForm) {
      editForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (state.streaming) return;
        const messageId = state.editingMessageId;
        const content = ($('#em-content').value || '').trim();
        if (!messageId) return;
        if (!content) {
          toast('Message cannot be empty.', 'error');
          return;
        }
        state.editingMessageId = null;
        $('#edit-message-dialog').close();
        sendMessage({ editMessageId: messageId, content });
      });
    }

    const editDialog = $('#edit-message-dialog');
    if (editDialog) {
      editDialog.addEventListener('close', () => {
        state.editingMessageId = null;
      });
    }

    const settingsForm = $('#sim-settings-form');
    if (settingsForm) {
      settingsForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const sim = state.sim;
        if (!sim) return;

        const tempRaw = ($('#ss-temp').value || '').trim();
        let temperature = null;
        if (tempRaw !== '') {
          temperature = Number.parseFloat(tempRaw);
          if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
            toast('Temperature must be between 0 and 2.', 'error');
            return;
          }
        }

        const depthRaw = ($('#ss-author-depth').value || '').trim();
        const depth = depthRaw === '' ? 4 : Number.parseInt(depthRaw, 10);
        const uptoRaw = ($('#ss-summary-upto').value || '').trim();
        const summaryUpTo = uptoRaw === '' ? 0 : Number.parseInt(uptoRaw, 10);

        try {
          const data = await api(`/api/simulations/${sim.id}`, {
            method: 'PATCH',
            body: {
              title: ($('#ss-title').value || '').trim(),
              systemPrompt: $('#ss-prompt').value || '',
              model: ($('#ss-model').value || '').trim(),
              temperature,
              avatar: ($('#ss-avatar').value || '').trim(),
              character: {
                name: ($('#ss-char-name').value || '').trim(),
                description: $('#ss-char-desc').value || '',
                personality: $('#ss-char-personality').value || '',
                scenario: $('#ss-char-scenario').value || '',
                firstMessage: $('#ss-char-first').value || '',
                exampleDialogue: $('#ss-char-example').value || '',
              },
              promptConfig: {
                userName: ($('#ss-user-name').value || '').trim(),
                authorNote: $('#ss-author-note').value || '',
                authorNoteDepth: Number.isFinite(depth) ? depth : 4,
                postHistory: $('#ss-post-history').value || '',
                systemSuffix: $('#ss-system-suffix').value || '',
              },
              memory: $('#ss-memory').value || '',
              contextSummary: $('#ss-summary').value || '',
              summaryUpTo: Number.isFinite(summaryUpTo) ? summaryUpTo : 0,
              lorebook: readLoreEditor(),
              characters: readRosterEditor(),
              tags: ($('#ss-tags').value || '')
                .split(',')
                .map((tag) => tag.trim())
                .filter(Boolean),
              folder: ($('#ss-folder').value || '').trim(),
            },
          });
          state.sim = data.simulation;
          $('#sim-settings-dialog').close();
          updateChatHeader();
          renderMessages();
          toast('Simulation updated.');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      const loreContainer = $('#ss-lorebook');
      const addLore = $('#ss-add-lore');
      if (addLore && loreContainer) {
        addLore.addEventListener('click', () => loreContainer.appendChild(loreRow(null)));
        loreContainer.addEventListener('click', (event) => {
          const remove = event.target.closest('.lore-remove');
          if (remove) remove.closest('.lore-row')?.remove();
        });
      }

      const rosterContainer = $('#ss-characters');
      const addCharacter = $('#ss-add-character');
      if (addCharacter && rosterContainer) {
        addCharacter.addEventListener('click', () => rosterContainer.appendChild(rosterRow(null)));
        rosterContainer.addEventListener('click', (event) => {
          const remove = event.target.closest('.roster-remove');
          if (remove) remove.closest('.roster-row')?.remove();
        });
      }

      const avatarPick = $('#ss-avatar-pick');
      const avatarFile = $('#ss-avatar-file');
      if (avatarPick && avatarFile) {
        avatarPick.addEventListener('click', () => avatarFile.click());
        avatarFile.addEventListener('change', async () => {
          const file = avatarFile.files && avatarFile.files[0];
          avatarFile.value = '';
          if (!file) return;
          avatarPick.disabled = true;
          try {
            const stored = await postMedia(file, { kind: 'image', name: 'avatar.png' });
            const avatarInput = $('#ss-avatar');
            if (avatarInput) avatarInput.value = stored.url;
          } catch (err) {
            toast(err.message || 'Could not upload that avatar.', 'error');
          } finally {
            avatarPick.disabled = false;
          }
        });
      }

      const summarize = $('#ss-summarize');
      if (summarize) {
        summarize.addEventListener('click', async () => {
          const sim = state.sim;
          if (!sim) return;
          const raw = ($('#ss-summary-upto').value || '').trim();
          const upTo = raw === '' ? Math.max(1, sim.messages.length - 6) : Number.parseInt(raw, 10);
          summarize.disabled = true;
          summarize.textContent = 'Summarizing…';
          try {
            const data = await api(`/api/simulations/${sim.id}/summarize`, {
              method: 'POST',
              body: { upTo },
            });
            state.sim = data.simulation;
            $('#ss-summary').value = data.summary || '';
            $('#ss-summary-upto').value = String(data.simulation.summaryUpTo || 0);
            updateChatHeader();
            toast('Summary written.');
          } catch (err) {
            toast(err.message || 'Could not summarize.', 'error');
          } finally {
            summarize.disabled = false;
            summarize.textContent = 'Summarize now';
          }
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------

  function route() {
    const hash = location.hash || '#/';
    if (hash.startsWith('#/sim/')) {
      renderChat(hash.slice('#/sim/'.length));
    } else if (hash.startsWith('#/settings')) {
      renderSettings();
    } else {
      renderHome();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme(currentTheme());
    wireDialogs();
    wireSimContextMenu();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* the app works without the offline shell */
      });
    }

    const themeToggle = $('#theme-toggle');
    if (themeToggle) themeToggle.addEventListener('click', toggleTheme);

    window.addEventListener('hashchange', route);
    route();
  });
})();
