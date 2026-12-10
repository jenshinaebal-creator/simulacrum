# Simulacrum

A local-first roleplay app. Point it at any OpenAI-compatible server, give a simulation a system prompt, and talk to it. Each simulation keeps its own prompt, model settings, and full message history.

Zero dependencies — plain Node.js server, vanilla frontend.

## Run

```bash
node server.js
# or
npm start
```

Open <http://127.0.0.1:6767>.

Node 20+ is required (the server uses built-in `fetch` and `AbortSignal.any`).

Environment overrides:

| Variable   | Default     | Meaning                          |
| ---------- | ----------- | -------------------------------- |
| `PORT`     | `6767`      | HTTP port                        |
| `HOST`     | `127.0.0.1` | Bind address                     |
| `DATA_DIR` | `./data`    | Where settings and chats live    |

## Android

```bash
./compile.sh          # builds the debug APK and writes ./apk.apk
```

The native client lives in `android/` (Kotlin + Compose). It keeps its chats on-device and imports a web-exported chat through the file button in the top-left corner of the home screen. Pressing Enter on the mobile keyboard adds a newline; send with the button.

## What it does

- **Settings page** — API key, base URL, default model, temperature, max tokens, connection test, model list fetch, web-search toggle, image-generation endpoint, user name, and context budget.
- **Simulations** — create from a blank prompt or one of the included presets (realistic world simulator, fantasy adventure, noir detective, sci-fi derelict). Each has its own system prompt, optional model and temperature overrides, and its own chat history.
- **Character cards** — import a Tavern V2/V3 card as JSON or PNG from the shelf. Name, description, personality, scenario, first message, example dialogue, tags, avatar, and embedded lorebook come along. The avatar shows on the shelf card and in the chat header.
- **Lorebook and memory** — keyword-triggered entries injected only when mentioned, plus an always-true memory block. Editable per simulation.
- **Prompt manager** — user name for `{{user}}`, `{{char}}`, `{{scenario}}` substitution, author's note injected at depth, post-history instructions, and a system suffix.
- **Context management** — a story summary replaces older turns in the model context, with a one-click “Summarize now” action and a live token meter in the chat header.
- **Model picker** — the chat header lists every id the connection reports, plus **Default**. Switching applies to the next turn and is saved with the simulation.
- **Chat** — streaming replies over SSE, stop button, regenerate, edit any user message, copy, **Branch** from any message, and swipe-style alternate takes with ‹ 1/2 › arrows. **Generate a response for me** drafts the player's next turn.
- **Group cast** — add several characters to one simulation and pick who replies each turn (or let the narrator voice everyone).
- **Images, video, and illustration** — attach any number of photos and clips; video is sampled into frames for the model and plays in the bubble. **Illustrate** calls an OpenAI-compatible image endpoint and drops the result into the chat.
- **Voice** — read any reply aloud with browser speech synthesis, and dictate into the composer with the microphone.
- **Web search and tools** — the model can call `web_search` (DuckDuckGo or SearXNG), `fetch_page`, `roll_dice`, `calculate`, `current_time`, and `get_weather`. The loop runs until it answers without tools.
- **Auto-title** — an untitled simulation names itself from the opening exchange.
- **Portable chats** — export JSON, Markdown, or a bundle that carries the media. The Android app imports all three and can push/pull against a running Node server.
- **Shelf** — search across titles, tags, folders, and character names; tag and folder fields on every simulation.
- **PWA** — installable shell with an offline cache; API calls always go to the network.
- **Themes** — white and dark, toggle in the top bar or the Appearance card in Settings.
- **Persistence** — one JSON file per simulation under `data/simulations/`. Settings, including the API key, live in `data/settings.json`. Images and videos live in `data/attachments/` and are copied on branch/import, then removed with their simulation.

## Android app

A native Kotlin + Jetpack Compose client lives in [`android/`](android/README.md). It talks directly to any OpenAI-compatible server with the same simulations, presets, streaming, message editing, media attachments, chat-header model picker, web search, and white/dark themes. The Android app does not need this Node server running.

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Compatible servers

Anything that implements `POST {baseUrl}/chat/completions` and `GET {baseUrl}/models`, for example:

- OpenAI — `https://api.openai.com/v1`
- Ollama — `http://127.0.0.1:11434/v1`
- LM Studio — `http://127.0.0.1:1234/v1`
- llama.cpp server — `http://127.0.0.1:8080/v1`
- vLLM, LiteLLM, or your own proxy — wherever `/v1` lives

If the base URL already ends in `/chat/completions`, that exact URL is used.

## API

| Method   | Path                              | Purpose                                     |
| -------- | --------------------------------- | ------------------------------------------- |
| `GET`    | `/api/settings`                   | Public settings; key is masked              |
| `PUT`    | `/api/settings`                   | Update connection defaults                  |
| `GET`    | `/api/test`                       | Test a base URL / key, return model ids     |
| `GET`    | `/api/models`                     | List the upstream model ids                 |
| `POST`   | `/api/test`                       | Test a base URL / key, return model ids     |
| `GET`    | `/api/simulations`                | List simulations with previews              |
| `POST`   | `/api/simulations`                | Create a simulation                         |
| `GET`    | `/api/simulations/:id`            | Full simulation with messages               |
| `PATCH`  | `/api/simulations/:id`            | Update title, prompt, model, temperature    |
| `DELETE` | `/api/simulations/:id`            | Delete a simulation                         |
| `POST`   | `/api/simulations/:id/messages`   | Send a message (SSE stream back)            |
| `POST`   | `/api/simulations/:id/suggest`    | Draft the player's next turn (JSON)         |
| `POST`   | `/api/simulations/:id/summarize`  | Summarize older turns into context          |
| `POST`   | `/api/simulations/:id/branch`     | Copy the chat up to a message               |
| `POST`   | `/api/simulations/:id/messages/:messageId/variant` | Switch the active take     |
| `POST`   | `/api/simulations/:id/illustrate` | Generate and store a scene image            |
| `GET`    | `/api/simulations/:id/bundle`     | Export simulation plus media as JSON        |
| `POST`   | `/api/simulations/import`         | Import a bundle (copy or replace)           |
| `POST`   | `/api/images`                     | Generate an image, return a data URL        |
| `POST`   | `/api/attachments`                | Upload raw media, returns its metadata      |
| `GET`    | `/api/attachments/:id.:ext`       | Serve stored media (supports Range)         |

The message endpoint accepts `{ "content": "..." }` for a normal turn, `{ "retry": true }` to drop the trailing assistant reply and regenerate, or `{ "editMessageId": "...", "content": "..." }` to rewrite a user message, truncate everything after it, and regenerate. A normal or edited turn may also include `"attachments": [{ "id": "...", "ext": "jpg", "kind": "image", ... }]` using objects returned by the upload endpoint. Video turns carry one `video` attachment plus its `frame` attachments (`parentId`, `atMs`). The SSE stream emits `start`, `delta`, `tool`, `error`, and `done` events as JSON.

Media uploads are raw bodies with a media `Content-Type`; metadata rides the query string (`kind`, `name`, `width`, `height`, `durationMs`, `parentId`, `atMs`). There is no byte cap and no per-message attachment cap.

The suggest endpoint accepts `{ "draft": "..." }` (optional) and returns `{ "text": "...", "model": "..." }`. It does not touch the stored history — the draft lands in the composer and only becomes a message when the user sends it.

## Notes

- The API key is stored in plain text in `data/settings.json`, because it has to be sent upstream in an `Authorization` header. The server binds to `127.0.0.1` by default and never returns the key to the browser (only a masked tail). Don't expose the server to the internet without putting authentication in front of it.
- The conversations are plain JSON; back up `data/` if a world matters.
- `roleplay.py` is the original CLI prototype against Ollama, kept untouched. The web app is independent of it.

## Layout

```
server.js            HTTP server, static files, SSE proxy, JSON storage
roleplay.js          characters, lorebook, prompt shaping, summaries
websearch.js         search, page reading, dice, math, time, weather
scripts/             verification suites used by GATES.md
public/index.html    shell, dialogs
public/styles.css    light/dark themes
public/app.js        routing, chat streaming, settings, export
public/presets.js    system prompt presets
public/sw.js         offline shell
android/             native Kotlin/Compose Android client
data/                created on first run (gitignored)
compile.sh           builds android/ and writes ./apk.apk
GATES.md             completion ledger for the roadmap build
```
