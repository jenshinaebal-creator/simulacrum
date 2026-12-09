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

- **Settings page** — API key, base URL, default model, temperature, max tokens, connection test, model list fetch.
- **Simulations** — create from a blank prompt or one of the included presets (realistic world simulator, fantasy adventure, noir detective, sci-fi derelict). Each has its own system prompt, optional model and temperature overrides, and its own chat history.
- **Chat** — streaming replies over SSE, stop button, regenerate last reply, edit any user message (drops everything after it and regenerates), copy messages, editable prompt. **Generate a response for me** drafts the player's next turn (optionally continuing text already in the composer) and drops it in the composer to edit before sending. Assistant prose renders light markdown (italics, bold, quotes, lists, code).
- **Portable chats** — right-click a simulation card and choose **Export chat** to download a `*.simulacrum.json` file. The Android app imports it from the top-left file button. Both read the same envelope: `format: "simulacrum.chat"`, `version: 1`, epoch-millis timestamps, and a `simulation` object holding the title, system prompt, model, temperature, and every message.
- **Themes** — white and dark, toggle in the top bar or the Appearance card in Settings. Defaults to the OS preference, remembers your choice.
- **Persistence** — one JSON file per simulation under `data/simulations/`. Settings, including the API key, live in `data/settings.json`.

## Android app

A native Kotlin + Jetpack Compose client lives in [`android/`](android/README.md). It talks directly to any OpenAI-compatible server with the same simulations, presets, streaming, message editing, and white/dark themes. The Android app does not need this Node server running.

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
| `POST`   | `/api/test`                       | Test a base URL / key, return model ids     |
| `GET`    | `/api/simulations`                | List simulations with previews              |
| `POST`   | `/api/simulations`                | Create a simulation                         |
| `GET`    | `/api/simulations/:id`            | Full simulation with messages               |
| `PATCH`  | `/api/simulations/:id`            | Update title, prompt, model, temperature    |
| `DELETE` | `/api/simulations/:id`            | Delete a simulation                         |
| `POST`   | `/api/simulations/:id/messages`   | Send a message (SSE stream back)            |
| `POST`   | `/api/simulations/:id/suggest`    | Draft the player's next turn (JSON)         |

The message endpoint accepts `{ "content": "..." }` for a normal turn, `{ "retry": true }` to drop the trailing assistant reply and regenerate, or `{ "editMessageId": "...", "content": "..." }` to rewrite a user message, truncate everything after it, and regenerate. The SSE stream emits `start`, `delta`, `error`, and `done` events as JSON.

The suggest endpoint accepts `{ "draft": "..." }` (optional) and returns `{ "text": "...", "model": "..." }`. It does not touch the stored history — the draft lands in the composer and only becomes a message when the user sends it.

## Notes

- The API key is stored in plain text in `data/settings.json`, because it has to be sent upstream in an `Authorization` header. The server binds to `127.0.0.1` by default and never returns the key to the browser (only a masked tail). Don't expose the server to the internet without putting authentication in front of it.
- The conversations are plain JSON; back up `data/` if a world matters.
- `roleplay.py` is the original CLI prototype against Ollama, kept untouched. The web app is independent of it.

## Layout

```
server.js            HTTP server, static files, SSE proxy, JSON storage
public/index.html    shell, dialogs
public/styles.css    light/dark themes
public/app.js        routing, chat streaming, settings, export
public/presets.js    system prompt presets
android/             native Kotlin/Compose Android client
data/                created on first run (gitignored)
compile.sh           builds android/ and writes ./apk.apk
```
