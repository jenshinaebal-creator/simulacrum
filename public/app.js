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
  };

  const state = {
    settings: null,
    sim: null,
    streaming: null,
    suggesting: null,
    editingMessageId: null,
    exportingId: null,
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
      '<button class="context-item" type="button" role="menuitem" data-act="export-sim">Export chat<span class="context-sub">JSON</span></button>';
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
      const item = event.target.closest('[data-act="export-sim"]');
      if (!item) return;
      const id = contextSimId;
      closeSimContextMenu();
      exportSimulation(id);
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

  function openSimSettingsDialog() {
    const dialog = $('#sim-settings-dialog');
    const sim = state.sim;
    if (!dialog || !sim) return;
    $('#ss-title').value = sim.title || '';
    $('#ss-prompt').value = sim.systemPrompt || '';
    $('#ss-model').value = sim.model || '';
    $('#ss-temp').value = sim.temperature == null ? '' : String(sim.temperature);
    dialog.showModal();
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
  // Home
  // -------------------------------------------------------------------------

  async function renderHome() {
    teardownStream();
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

    const cards = simulations
      .map((sim) => {
        const preview = sim.preview || 'No system prompt yet.';
        const model = sim.model || (state.settings && state.settings.model) || 'model from settings';
        return `
          <article class="sim-card" data-id="${sim.id}" tabindex="0" role="button" aria-label="Open ${escapeHtml(sim.title)}">
            <h3 class="sim-card-title">${escapeHtml(sim.title)}</h3>
            <p class="sim-card-preview">${escapeHtml(preview)}</p>
            <div class="sim-card-meta">
              <span>${countLabel(sim.messageCount)}</span>
              <span class="dot"></span>
              <span>${escapeHtml(model)}</span>
              <span class="dot"></span>
              <span>${escapeHtml(relativeTime(sim.updatedAt))}</span>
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
        <button class="btn btn-primary" id="new-sim-button" type="button">${ICONS.plus} Make new simulation</button>
      </div>
      ${
        simulations.length
          ? `<div class="sim-grid">${cards}</div>`
          : `<div class="empty-state">
               <h2>Nothing on the shelf yet</h2>
               <p>Every simulation is a separate conversation with its own system prompt, and it keeps the full history. Start one.</p>
               <button class="btn btn-primary" id="empty-new-sim" type="button">${ICONS.plus} Make new simulation</button>
             </div>`
      }`;

    const newButton = $('#new-sim-button') || $('#empty-new-sim');
    if (newButton) newButton.addEventListener('click', openNewSimDialog);

    const grid = $('.sim-grid');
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

    let actions = '';
    if (!opts.pending) {
      const editAction = isAssistant
        ? ''
        : '<button class="msg-action" type="button" data-act="edit-message">Edit</button>';
      actions = `<div class="msg-actions">${editAction}<button class="msg-action" type="button" data-act="copy">Copy</button>${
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

  function updateChatHeader() {
    const sim = state.sim;
    if (!sim) return;
    const title = $('.chat-title');
    if (title) title.textContent = sim.title;
    const sub = $('.chat-sub');
    if (sub) {
      const model = sim.model || (state.settings && state.settings.model) || 'no model';
      sub.textContent = `${countLabel(sim.messages.length)} · ${model}`;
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

  async function renderChat(id) {
    teardownStream();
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
        <div class="chat-heading">
          <h1 class="chat-title"></h1>
          <span class="chat-sub"></span>
        </div>
        <div class="chat-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-act="edit" title="Simulation settings">${ICONS.pencil}<span class="btn-label">Settings</span></button>
          <button class="btn btn-ghost btn-sm btn-danger-ghost" type="button" data-act="delete-sim" title="Delete simulation" aria-label="Delete simulation">${ICONS.trash}</button>
        </div>
      </header>
      <div class="messages scroll-thin" id="messages" tabindex="-1"></div>
      <form class="composer" id="composer" autocomplete="off">
        <div class="composer-inner">
          <textarea id="composer-input" rows="1" placeholder="What do you do or say?" aria-label="Your message"></textarea>
          <button class="btn btn-primary btn-sm send-btn" type="submit">Send</button>
          <button class="btn btn-ghost btn-sm stop-btn" type="button">Stop</button>
        </div>
        <div class="composer-foot">
          <button class="btn btn-ghost btn-sm generate-btn" id="generate-btn" type="button" title="Generate a response for me" aria-label="Generate a response for me">${ICONS.spark}<span class="btn-label">Generate a response for me</span></button>
          <div class="composer-hint"><kbd>Enter</kbd> to send &nbsp;·&nbsp; <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</div>
        </div>
      </form>`;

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
      if (button.dataset.act === 'edit') {
        openSimSettingsDialog();
        return;
      }
      if (button.dataset.act === 'delete-sim') {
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
      }
    });

    messagesEl.addEventListener('scroll', () => {
      const stick = isNearBottom(messagesEl);
      const composer = $('#composer');
      if (composer) composer.dataset.pinned = stick ? '1' : '0';
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value;
      if (!value.trim() || state.streaming || state.suggesting) return;
      input.value = '';
      autoResize(input);
      sendMessage({ content: value });
    });

    const generate = $('#generate-btn');
    if (generate) generate.addEventListener('click', generateReply);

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
      if (!content) return;

      messagesEl.querySelector('#chat-empty')?.remove();

      const pending = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        content,
        createdAt: new Date().toISOString(),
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

    const paint = () => {
      streaming.frame = 0;
      if (!streaming.placeholder.isConnected) return;
      const content = streaming.placeholder.querySelector('.msg-content');
      if (!content) return;
      content.innerHTML = `${renderMarkdown(streaming.full)}<span class="cursor-blink"></span>`;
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
            { role: 'assistant', content: event.message.content, id: event.message.id },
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
        : { content: opts.content };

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
          </div>

          <div class="form-actions">
            <button class="btn btn-primary" type="submit" id="save-settings">Save settings</button>
            <button class="btn btn-ghost" type="button" id="test-connection">Test connection</button>
            <span class="form-status" id="settings-status"></span>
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

        try {
          const data = await api(`/api/simulations/${sim.id}`, {
            method: 'PATCH',
            body: {
              title: ($('#ss-title').value || '').trim(),
              systemPrompt: $('#ss-prompt').value || '',
              model: ($('#ss-model').value || '').trim(),
              temperature,
            },
          });
          state.sim = data.simulation;
          $('#sim-settings-dialog').close();
          updateChatHeader();
          toast('Simulation updated.');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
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

    const themeToggle = $('#theme-toggle');
    if (themeToggle) themeToggle.addEventListener('click', toggleTheme);

    window.addEventListener('hashchange', route);
    route();
  });
})();
