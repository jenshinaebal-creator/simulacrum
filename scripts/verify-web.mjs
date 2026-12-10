import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const INDEX = path.join(root, 'public', 'index.html');
const DATA = path.join(os.tmpdir(), 'simulacrum-verify-web-data');
const BASE = 'http://127.0.0.1:6922';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG_B64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypisom', 'ascii'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from('isomiso2', 'ascii'),
  Buffer.alloc(32, 0x11),
]);

function jsonReply(res, payload) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function sse(res, pieces) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const piece of pieces) res.write(`data: ${JSON.stringify(piece)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function mockUpstream() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (req.url.includes('/models')) {
          jsonReply(res, { data: [{ id: 'mock-vision' }, { id: 'mock-tools' }] });
          return;
        }
        if (req.url.includes('/images/generations')) {
          jsonReply(res, { data: [{ b64_json: PNG.toString('base64') }] });
          return;
        }
        if (!req.url.includes('/chat/completions')) {
          res.writeHead(404).end();
          return;
        }

        const body = JSON.parse(raw);
        const system = (body.messages || []).find((m) => m.role === 'system')?.content || '';
        const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user');
        const userText = typeof lastUser?.content === 'string' ? lastUser.content : '';
        const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
        const sawToolResult = (body.messages || []).some((m) => m.role === 'tool');
        const sawImage = JSON.stringify(body.messages || []).includes('image_url');

        if (system.includes('You name roleplay scenes')) {
          jsonReply(res, { choices: [{ message: { content: 'Harbour Light' } }] });
          return;
        }
        if (userText.includes('Summarize the story so far')) {
          jsonReply(res, { choices: [{ message: { content: 'They met at the harbour.' } }] });
          return;
        }
        if (body.stream === false) {
          jsonReply(res, { choices: [{ message: { content: 'Quiet answer.' } }] });
          return;
        }
        if (body.model === 'mock-tools' && hasTools && !sawToolResult) {
          sse(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_ui_search',
                        type: 'function',
                        function: { name: 'web_search', arguments: '{"query":"lighthouse"}' },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            },
          ]);
          return;
        }

        const reply = sawToolResult
          ? 'The search says a lighthouse is a tower with a light.'
          : sawImage
            ? 'She studies the photo and the film you brought her.'
            : 'She waits for you to say something.';
        sse(
          res,
          (reply.match(/.{1,16}/gs) || []).map((piece) => ({ choices: [{ delta: { content: piece } }] })),
        );
      });
    });
    srv.listen(6921, '127.0.0.1', () => resolve(srv));
  });
}

function searchFixture() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      jsonReply(res, {
        results: [
          {
            title: 'Lighthouse — Wikipedia',
            url: 'https://en.wikipedia.org/wiki/Lighthouse',
            content: 'A lighthouse is a tower with a light at the top.',
          },
        ],
      });
    });
    srv.listen(6923, '127.0.0.1', () => resolve(srv));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const results = [];
function check(label, ok, extra = '') {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  ${extra}` : ''}`);
}

async function main() {
  await fs.rm(DATA, { recursive: true, force: true });
  await fs.mkdir(DATA, { recursive: true });
  await fs.writeFile(
    path.join(DATA, 'settings.json'),
    JSON.stringify({
      baseUrl: 'http://127.0.0.1:6921/v1',
      apiKey: '',
      model: 'mock-vision',
      temperature: 0.9,
      maxTokens: 500,
      searchEnabled: true,
      searchProvider: 'searxng',
      searchBaseUrl: 'http://127.0.0.1:6923',
      imageBaseUrl: 'http://127.0.0.1:6921/v1',
      imageModel: 'mock-image',
      imageSize: '1024x1024',
    }),
  );

  const mock = await mockUpstream();
  const search = await searchFixture();
  const app = spawn(process.execPath, [path.join(root, 'server.js')], {
    env: { ...process.env, PORT: '6922', HOST: '127.0.0.1', DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  app.stdout.on('data', (d) => (appLog += d));
  app.stderr.on('data', (d) => (appLog += d));

  await waitFor(async () => {
    try {
      const response = await fetch(`${BASE}/api/settings`);
      return response.status === 200;
    } catch {
      return false;
    }
  }, 'server');

  const dom = await JSDOM.fromFile(INDEX, {
    url: `${BASE}/`,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async (input, init) => {
        const opts = { ...(init || {}) };
        if (opts.signal && !(opts.signal instanceof AbortSignal)) delete opts.signal;
        if (opts.body && typeof opts.body === 'object' && typeof opts.body.size === 'number' && !Buffer.isBuffer(opts.body)) {
          const bytes = await new Promise((resolve, reject) => {
            const reader = new window.FileReader();
            reader.onload = () => resolve(Buffer.from(reader.result));
            reader.onerror = () => reject(new Error('could not read the blob'));
            reader.readAsArrayBuffer(opts.body);
          });
          opts.body = bytes;
          opts.duplex = 'half';
        }
        return fetch(new URL(typeof input === 'string' ? input : input.url, BASE), opts);
      };
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      window.TextDecoder = TextDecoder;
      window.TextEncoder = TextEncoder;
      window.createImageBitmap = async () => ({ width: 1024, height: 768, close() {} });
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { fillStyle: '', fillRect() {}, drawImage() {}, imageSmoothingQuality: '' };
      };
      window.HTMLCanvasElement.prototype.toBlob = function (cb) {
        const bytes = Uint8Array.from(atob(JPEG_B64), (c) => c.charCodeAt(0));
        cb(new window.Blob([bytes], { type: 'image/jpeg' }));
      };
      let blobId = 0;
      window.URL.createObjectURL = () => `blob:test-${++blobId}`;
      window.URL.revokeObjectURL = () => {};

      const media = window.HTMLMediaElement.prototype;
      Object.defineProperty(media, 'duration', { get() { return 6; }, configurable: true });
      Object.defineProperty(media, 'videoWidth', { get() { return 640; }, configurable: true });
      Object.defineProperty(media, 'videoHeight', { get() { return 360; }, configurable: true });
      Object.defineProperty(media, 'currentTime', {
        get() { return this._time || 0; },
        set(value) {
          this._time = value;
          setTimeout(() => this.dispatchEvent(new window.Event('seeked')), 0);
        },
        configurable: true,
      });
      Object.defineProperty(media, 'src', {
        get() { return this._src || ''; },
        set(value) {
          this._src = value;
          setTimeout(() => this.dispatchEvent(new window.Event('loadedmetadata')), 0);
        },
        configurable: true,
      });
      window.HTMLDialogElement.prototype.showModal = function () {
        this.open = true;
      };
      window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new window.Event('close'));
      };
      window.speechSynthesis = { cancel() {}, speak() {} };
      window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    },
  });

  const { window } = dom;
  const doc = window.document;

  try {
    await waitFor(() => doc.querySelector('#new-sim-button'), 'home screen');
    doc.querySelector('#new-sim-button').click();
    doc.querySelector('#ns-title').value = 'Media smoke';
    doc.querySelector('#ns-prompt').value = 'You are a test partner.';
    doc.querySelector('#new-sim-form').requestSubmit();

    await waitFor(() => doc.querySelector('#composer'), 'chat screen');
    const select = await waitFor(
      () => (doc.querySelector('#chat-model')?.options.length > 1 ? doc.querySelector('#chat-model') : null),
      'model picker',
    );
    check('model picker lists models', Array.from(select.options).some((o) => o.value === 'mock-tools'));

    const input = doc.querySelector('#attach-input');
    const imageFile = new window.File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [imageFile], configurable: true });
    input.dispatchEvent(new window.Event('change'));
    await waitFor(() => doc.querySelector('#attach-strip .attach-thumb'), 'image thumb');

    const videoFile = new window.File([new Uint8Array(MP4)], 'clip.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [videoFile], configurable: true });
    input.dispatchEvent(new window.Event('change'));
    await waitFor(() => doc.querySelector('#attach-strip .attach-thumb.is-video'), 'video thumb');
    check('video preview', Boolean(doc.querySelector('.attach-badge')));

    const textarea = doc.querySelector('#composer-input');
    textarea.value = 'Look at this.';
    doc.querySelector('#composer').requestSubmit();

    await waitFor(() => doc.querySelector('.msg-user .msg-video'), 'video bubble');
    await waitFor(() => doc.querySelector('.msg-user .msg-image img'), 'image bubble');
    await waitFor(
      () => Array.from(doc.querySelectorAll('.msg-assistant .msg-content')).some((el) => el.textContent.includes('film')),
      'assistant reply',
    );
    check('media message renders', true);

    const simId = window.location.hash.replace('#/sim/', '');
    const stored = await fetch(`${BASE}/api/simulations/${simId}`).then((r) => r.json());
    const kinds = (stored.simulation.messages.find((m) => m.role === 'user')?.attachments || []).map((a) => a.kind);
    check('video and frames persisted', kinds.filter((k) => k === 'frame').length === 3, kinds.join(','));

    // Regenerate creates a sibling take with arrows.
    const regenerate = doc.querySelector('[data-act="retry"]');
    check('regenerate control present', Boolean(regenerate));
    if (regenerate) {
      regenerate.click();
      await waitFor(() => doc.querySelector('.variant-count'), 'variant controls');
      check('variant arrows appear', true, doc.querySelector('.variant-count')?.textContent || '');
    }

    // Illustrate the latest reply.
    const illustrate = doc.querySelector('[data-act="illustrate"]');
    check('illustrate control present', Boolean(illustrate));
    if (illustrate) {
      illustrate.click();
      await waitFor(() => doc.querySelector('.msg-assistant .msg-image img'), 'illustration');
      check('illustration renders', true);
    }

    // Branch from the first message.
    const branch = doc.querySelector('[data-act="branch"]');
    check('branch control present', Boolean(branch));
    if (branch) {
      branch.click();
      await waitFor(() => window.location.hash !== `#/sim/${simId}`, 'branch navigation');
      const branchId = window.location.hash.replace('#/sim/', '');
      const branchSim = await fetch(`${BASE}/api/simulations/${branchId}`).then((r) => r.json());
      check(
        'branch copies history',
        branchSim.simulation.title.includes('(branch)') && branchSim.simulation.messages.length >= 1,
      );
    }

    // Switch to the tools model and run a search turn.
    await waitFor(() => doc.querySelector('#composer'), 'branch chat');
    const branchId = window.location.hash.replace('#/sim/', '');
    const selectNow = doc.querySelector('#chat-model');
    selectNow.value = 'mock-tools';
    selectNow.dispatchEvent(new window.Event('change'));
    await waitFor(async () => {
      const current = await fetch(`${BASE}/api/simulations/${branchId}`).then((r) => r.json());
      return current.simulation.model === 'mock-tools';
    }, 'model switch');

    const searchResponse = await fetch(`${BASE}/api/simulations/${branchId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Search for a lighthouse.' }),
    });
    await searchResponse.text();
    const after = await fetch(`${BASE}/api/simulations/${branchId}`).then((r) => r.json());
    check(
      'search turn saved',
      after.simulation.messages.some((m) => m.role === 'assistant' && m.content.includes('lighthouse')),
    );
  } catch (err) {
    check('exception', false, err.stack || err.message);
  } finally {
    window.close();
    app.kill('SIGTERM');
    mock.close();
    search.close();
  }

  const failed = results.filter((r) => !r.ok).length;
  if (failed) {
    console.log('--- server log ---\n' + appLog);
    console.log(`${failed} checks failed`);
    process.exit(1);
  }
  console.log('WEB CHECKS PASSED');
}

main();
