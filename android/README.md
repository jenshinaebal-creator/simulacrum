# Simulacrum for Android

Native Kotlin + Jetpack Compose client for any OpenAI-compatible chat completions server. Same bench as the web app: simulations with their own system prompt and history, streaming replies, editing, white and dark themes.

The Android app talks directly to your model server. It does **not** need the Node web app in this repository to be running.

## Build

Requirements: Android Studio (Ladybug or newer) or JDK 17+ with Android SDK 35, build-tools 35.0.0.

From `android/`:

```bash
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The APK lands at `app/build/outputs/apk/debug/app-debug.apk`. It is debug-signed and installable as-is. For a Play/release build, open the project in Android Studio and use a signed release build type.

`local.properties` is gitignored. Android Studio writes it automatically; on a command line, set `sdk.dir` to your SDK path.

Minimum Android: 8.0 (API 26). Target/compile SDK: 35.

## Configure

Open **Settings**:

- **Base URL** — the part before `/chat/completions`:
  - OpenAI: `https://api.openai.com/v1`
  - Ollama: `http://<host>:11434/v1`
  - LM Studio: `http://<host>:1234/v1`
  - llama.cpp: `http://<host>:8080/v1`
  - A proxy or any compatible server.
- **API key** — optional. Local servers such as Ollama usually ignore it. Stored in the app's private storage.
- **Default model** — used unless a simulation overrides it. **Load** asks `GET {baseUrl}/models` for the list.
- **Temperature** and **max tokens** — defaults for new messages; a simulation can override the temperature.
- **Test connection** — confirms the URL/key and lists the models the server reports.

Android blocks cleartext HTTP by default; this app explicitly allows it so you can reach an Ollama or LM Studio instance on your LAN. Use HTTPS for remote servers when you can.

## Features

- **Simulations** — create with a title, system prompt, optional model and temperature override, and a preset (realistic world simulator, fantasy adventure, noir detective, sci-fi derelict). Each simulation has its own message history stored locally.
- **Chat** — streaming replies, Stop, Regenerate, Copy, and **Edit** on any user message. Editing rewinds the conversation: everything after that message is removed and a fresh reply is generated from the edited text.
- **Model picker** — the model chip in the chat top bar opens a menu of every id the connection reports, plus **Default** and **Refresh models**.
- **Characters and cards** — import Tavern V2/V3 cards as JSON or PNG from the home menu. Name, description, personality, scenario, first message, example dialogue, tags, avatar, and lorebook are kept. Avatars show on the shelf.
- **Lorebook, memory, prompt controls** — keyword lore entries, an always-true memory block, `{{user}}`/`{{char}}` substitution, author's note at depth, post-history instructions, and a system suffix, all editable in the simulation dialog.
- **Context** — “Summarize old turns” stores a summary and moves the context start point; the header shows a live token estimate against the configured budget.
- **Alternate takes and branching** — Regenerate stores a sibling take with ‹ 1/2 › arrows; Branch copies the chat up to any message, including its media.
- **Group cast** — add several characters and pick who replies from the speaker bar.
- **Images and video** — the paperclip opens the system picker; clips are copied for playback and sampled into frames for the model.
- **Illustrate** — calls the image endpoint from Settings and adds the picture to the chat.
- **Voice** — Speak reads a reply with Android TTS.
- **Web search and tools** — optional search plus dice, calculator, time, and weather tools. The streaming bubble shows what the model is doing.
- **Bundles and sync** — export a bundle with media through the chat menu; import bundles from the home file button; push and pull against a Simulacrum Node server using the URL in Settings.
- **Generate a response for me** — the spark button in the composer drafts your next turn (continuing any text already typed), then drops it in the composer to edit before sending. It never touches stored history.
- **Themes** — White and Dark, plus System. Toggle from the top bar or Settings; the choice persists.
- **Streaming** — SSE parsing with a plain-JSON fallback for servers that ignore `stream: true`. Partial replies are saved when you press Stop.
- **Persistence** — one JSON file per simulation, written atomically after each turn.

## Data and privacy

- Settings: `<app files>/settings.json`
- Simulations: `<app files>/simulations/<uuid>.json`
- Attachments: `<app files>/attachments/` — images and sampled frames as `.jpg`, videos in their original container. Referenced from message JSON and deleted with the simulation.
- The API key is stored in plain text in app-private storage because it must be sent upstream in an `Authorization` header. It is never written to logs. On a rooted device or with `adb backup`, app data can be extracted; treat the device accordingly.
- The app has only the `INTERNET` permission.

## Source layout

```
app/src/main/java/com/ollie/simulacrum/
  MainActivity.kt          edge-to-edge Compose entry point
  App.kt                   root navigation, theme, snackbars
  data/
    Models.kt              @Serializable settings, simulations, messages, attachments
    Storage.kt             atomic JSON files, settings store
    ChatApi.kt             OkHttp SSE streaming, vision payloads, tool loop, images
    WebTools.kt            search, page reading, dice, math, time, weather
    PromptBuilder.kt       characters, lorebook, prompt shaping, summaries
    CharacterCard.kt       Tavern JSON/PNG card import
    MediaAttachments.kt    image downscale, video copy and frame sampling
    ServerSync.kt          push/pull bundles against a Node server
    Presets.kt             asset-backed prompt presets
  ui/
    AppViewModel.kt        state, streaming, edit/regenerate, persistence
    Theme.kt               light and dark Material 3 color schemes
    components/            markdown, dialogs, spark avatar
    screens/               Home, Chat, Settings
app/src/main/assets/presets/   the four system prompts
```

## Notes

- The Node app in the repository root is the web version. If you want the Android app to use the same upstream model server, copy that server's base URL/key into Android Settings — don't point it at the Simulacrum web port, which serves its own frontend API rather than the OpenAI-compatible one.
- The web app's `data/` folder is unrelated to the Android app's private storage.
- Conversation JSON is portable in shape: roles, content, timestamps, and the simulation's prompt/model/temperature. No cloud sync is built in.
