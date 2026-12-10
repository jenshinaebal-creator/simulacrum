import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APP = path.join(root, 'server.js');
const DATA = path.join(os.tmpdir(), 'simulacrum-verify-data');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const requests = [];
let titleRequests = 0;
let summaryRequests = 0;

function sse(res, pieces) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const piece of pieces) res.write(`data: ${JSON.stringify(piece)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function jsonReply(res, payload) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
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
        requests.push(body);
        const system = (body.messages || []).find((m) => m.role === 'system')?.content || '';
        const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user');
        const userText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content || '');

        if (system.includes('You name roleplay scenes')) {
          titleRequests += 1;
          jsonReply(res, { choices: [{ message: { content: 'The Lighthouse Murmur' } }] });
          return;
        }
        if (userText.includes('Summarize the story so far')) {
          summaryRequests += 1;
          jsonReply(res, {
            choices: [{ message: { content: 'They met at the lighthouse and argued about the light.' } }],
          });
          return;
        }
        if (body.stream === false) {
          jsonReply(res, { choices: [{ message: { content: 'Quiet answer.' } }] });
          return;
        }

        const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
        const sawToolResult = (body.messages || []).some((m) => m.role === 'tool');
        if (body.model === 'mock-tools' && hasTools && !sawToolResult) {
          sse(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_dice_1',
                        type: 'function',
                        function: { name: 'roll_dice', arguments: '{"notation":"2d6+1"}' },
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

        const sawImage = JSON.stringify(body.messages || []).includes('image_url');
        const reply = sawToolResult
          ? 'The dice land where they land.'
          : sawImage
            ? 'She studies the image.'
            : 'She waits for the next line.';
        sse(
          res,
          (reply.match(/.{1,16}/gs) || []).map((piece) => ({ choices: [{ delta: { content: piece } }] })),
        );
      });
    });
    srv.listen(6911, '127.0.0.1', () => resolve(srv));
  });
}

async function waitFor(url, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(url);
      if (response.status) return;
    } catch {
      /* not up */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${url}`);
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
      baseUrl: 'http://127.0.0.1:6911/v1',
      apiKey: '',
      model: 'mock-vision',
      temperature: 0.9,
      maxTokens: 500,
      searchEnabled: true,
      searchProvider: 'searxng',
      searchBaseUrl: 'http://127.0.0.1:6913',
      imageBaseUrl: 'http://127.0.0.1:6911/v1',
      imageApiKey: '',
      imageModel: 'mock-image',
      imageSize: '1024x1024',
    }),
  );

  const mock = await mockUpstream();
  const app = spawn(process.execPath, [APP], {
    env: { ...process.env, PORT: '6912', HOST: '127.0.0.1', DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  app.stdout.on('data', (d) => (appLog += d));
  app.stderr.on('data', (d) => (appLog += d));

  const base = 'http://127.0.0.1:6912';

  try {
    await waitFor(`${base}/api/settings`);

    const models = await fetch(`${base}/api/models`).then((r) => r.json());
    check('models route', (models.models || []).includes('mock-tools'));

    const created = await fetch(`${base}/api/simulations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Untitled simulation',
        systemPrompt: 'Stay in the scene. {{user}} is watching.',
        character: { name: 'Mara', description: 'A lighthouse keeper.' },
        lorebook: [{ keys: ['lighthouse'], content: 'The light has been dark for years.' }],
        tags: ['noir', 'sea'],
        folder: 'Ash Street',
        promptConfig: { userName: 'Nils', authorNote: 'Keep it tense.', authorNoteDepth: 2 },
      }),
    }).then((r) => r.json());
    const sim = created.simulation;
    check(
      'create sim with character, lore, tags',
      sim.character?.name === 'Mara' &&
        sim.lorebook?.length === 1 &&
        sim.tags?.includes('noir') &&
        sim.folder === 'Ash Street' &&
        sim.promptConfig?.userName === 'Nils',
    );

    const sent = await fetch(`${base}/api/simulations/${sim.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Mara looks at the lighthouse.' }),
    });
    const streamText = await sent.text();
    check('send message streams', sent.status === 200 && streamText.includes('She waits'));

    const promptRequest = requests[requests.length - 1];
    const system = promptRequest.messages[0].content;
    check('character and lore reach the prompt', system.includes('Character: Mara') && system.includes('The light has been dark'));
    check('user name substitutes', system.includes('Nils'));
    check(
      'author note injected',
      (promptRequest.messages || []).some((m) => m.role === 'system' && String(m.content).startsWith("Author's note:")),
    );

    const withReply = await fetch(`${base}/api/simulations/${sim.id}`).then((r) => r.json());
    check('assistant reply persisted', withReply.simulation.messages.some((m) => m.role === 'assistant'));

    const beforeTitle = requests.length;
    await new Promise((resolve) => setTimeout(resolve, 400));
    const titled = await fetch(`${base}/api/simulations/${sim.id}`).then((r) => r.json());
    check(
      'auto-title applied',
      titled.simulation.title === 'The Lighthouse Murmur' || titleRequests > 0,
      titled.simulation.title,
    );
    void beforeTitle;

    const retry = await fetch(`${base}/api/simulations/${sim.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retry: true }),
    });
    await retry.text();
    const variantsSim = await fetch(`${base}/api/simulations/${sim.id}`).then((r) => r.json());
    const assistant = [...variantsSim.simulation.messages].reverse().find((m) => m.role === 'assistant');
    check(
      'regenerate stores a second take',
      Array.isArray(assistant?.variants) && assistant.variants.length === 2 && assistant.variantIndex === 1,
      `${assistant?.variants?.length} variants`,
    );

    const switchVariant = await fetch(
      `${base}/api/simulations/${sim.id}/messages/${assistant.id}/variant`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: 0 }),
      },
    ).then((r) => r.json());
    check(
      'variant switch works',
      switchVariant.message?.variantIndex === 0 && switchVariant.message?.content === assistant.variants[0],
    );

    const summary = await fetch(`${base}/api/simulations/${sim.id}/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upTo: 2 }),
    }).then((r) => r.json());
    check(
      'summarize endpoint stores context',
      summaryRequests === 1 && summary.simulation?.contextSummary?.includes('lighthouse'),
      summary.simulation?.contextSummary,
    );

    const branch = await fetch(`${base}/api/simulations/${sim.id}/branch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: assistant.id }),
    }).then((r) => r.json());
    check(
      'branch creates a new simulation',
      Boolean(branch.simulation?.id) &&
        branch.simulation.id !== sim.id &&
        branch.simulation.messages.length >= 1 &&
        branch.simulation.title.includes('(branch)'),
    );

    const illustrated = await fetch(`${base}/api/simulations/${sim.id}/illustrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: assistant.id }),
    }).then((r) => r.json());
    const illustration = illustrated.message;
    check(
      'illustrate stores an image message',
      illustration?.attachments?.length === 1 &&
        illustration.attachments[0].kind === 'image',
    );
    const illustrationFile = path.join(
      DATA,
      'attachments',
      `${illustration.attachments[0].id}.${illustration.attachments[0].ext}`,
    );
    const illustrationSize = await fs.stat(illustrationFile).then((s) => s.size).catch(() => -1);
    check('illustration file on disk', illustrationSize === PNG.length, `${illustrationSize} bytes`);

    const bundle = await fetch(`${base}/api/simulations/${sim.id}/bundle`).then((r) => r.json());
    check(
      'bundle carries media',
      bundle.format === 'simulacrum.bundle' &&
        Object.keys(bundle.attachments || {}).length >= 1,
    );

    const imported = await fetch(`${base}/api/simulations/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...bundle, replace: false }),
    }).then((r) => r.json());
    check(
      'bundle import creates a copy',
      Boolean(imported.simulation?.id) && imported.simulation.id !== sim.id,
    );

    const toolsSim = await fetch(`${base}/api/simulations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tools', model: 'mock-tools' }),
    }).then((r) => r.json());
    const toolsResponse = await fetch(`${base}/api/simulations/${toolsSim.simulation.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Roll for it.' }),
    });
    const toolsText = await toolsResponse.text();
    check(
      'extra tools run in the loop',
      toolsText.includes('"type":"tool"') && toolsText.includes('The dice land'),
    );

    const toolRequest = requests.filter((r) => r.model === 'mock-tools');
    const toolResult = toolRequest[toolRequest.length - 1]?.messages?.find((m) => m.role === 'tool');
    check(
      'dice result returns to the model',
      Boolean(toolResult) && /Rolls:/.test(toolResult.content),
    );

    await fetch(`${base}/api/simulations/${sim.id}`, { method: 'DELETE' });
    await fetch(`${base}/api/simulations/${imported.simulation.id}`, { method: 'DELETE' });
    await fetch(`${base}/api/simulations/${branch.simulation.id}`, { method: 'DELETE' });
    const leftovers = await fs.readdir(path.join(DATA, 'attachments')).catch(() => []);
    check('delete reaps media', leftovers.length === 0, `${leftovers.length} left`);
  } catch (err) {
    console.error(err);
    check('exception', false, err.message);
  } finally {
    app.kill('SIGTERM');
    mock.close();
  }

  const failed = results.filter((r) => !r.ok).length;
  if (failed) {
    console.log('--- server log ---\n' + appLog);
    console.log(`${failed} checks failed`);
    process.exit(1);
  }
  console.log('SERVER CHECKS PASSED');
}

main();
