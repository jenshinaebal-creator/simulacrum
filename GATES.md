# Gates: full roleplay roadmap

OWNS: server.js, websearch.js, public/**, android/**, scripts/**, package.json, README.md, android/README.md, .gitignore

Scope: character cards, lorebook, context summary, variants and branching, prompt manager, group chat, TTS/STT, image generation, extra tools, auto-title, media bundles, server sync, search/tags/folders, PWA, markdown export; Android rebuilt and uploaded.

- [x] G1: server and tool modules parse
  CHECK: node scripts/verify-syntax.mjs
  EXPECT: SYNTAX OK
  EVIDENCE: automatic-evidence=v1; definition-sha256=4e63ee168723de49cd7781253a11b4a7058e2dbf24eb8737db01937538ad5d84; exit=0; EXPECT=matched; output-sha256=27585b808b599af65cdae2d5a3a9c9b5929e16e387a6b09380e2b68ec491c72c; output-bytes=10; shell=/bin/sh; cwd=/home/pidaras/roleplay; path=398bdce9d9fd/14 entries

- [x] G2: server API suite passes
  CHECK: node scripts/verify-server.mjs
  EXPECT: SERVER CHECKS PASSED
  EVIDENCE: automatic-evidence=v1; definition-sha256=d167af09dc30cc965f2966ea6ae3a164356afbcf50ac9f22b262d17344b1d121; exit=0; EXPECT=matched; output-sha256=2f6a092485b8ac663a1fa0209533318ad157d5baa77b301ebae1b993709ecf3f; output-bytes=750; shell=/bin/sh; cwd=/home/pidaras/roleplay; path=398bdce9d9fd/14 entries

- [x] G3: web client suite passes
  CHECK: node scripts/verify-web.mjs
  EXPECT: WEB CHECKS PASSED
  EVIDENCE: automatic-evidence=v1; definition-sha256=65cd2eea60f7f82970fc444c0f1459d1bf10b38272ccec4dbab24e28a34bff1d; exit=0; EXPECT=matched; output-sha256=91f6b8e47d8e663fa81b6784692d40c175e5541bda9d152b4d96229bb69574fc; output-bytes=369; shell=/bin/sh; cwd=/home/pidaras/roleplay; path=398bdce9d9fd/14 entries

- [x] G4: android debug build succeeds
  CHECK: JAVA_HOME=/tmp/opencode/android-tools/jdk-21.0.13.1+2 ./gradlew :app:assembleDebug --console=plain
  CWD: android
  EXPECT: BUILD SUCCESSFUL
  EVIDENCE: automatic-evidence=v1; definition-sha256=74418249026c265d2d1ef007bd976af6d336c13ab474a57cb2b74d736cda3bf0; exit=0; EXPECT=matched; output-sha256=bb5df4803b53436391d1102acd8ee0cac854587bd7ad4f913dc2a28842b82808; output-bytes=2018; shell=/bin/sh; cwd=/home/pidaras/roleplay/android; path=398bdce9d9fd/14 entries

- [x] G5: android unit tests pass
  CHECK: JAVA_HOME=/tmp/opencode/android-tools/jdk-21.0.13.1+2 ./gradlew :app:testDebugUnitTest --console=plain
  CWD: android
  EXPECT: BUILD SUCCESSFUL
  EVIDENCE: automatic-evidence=v1; definition-sha256=5e22cfdce4366364604bc35cd40f30bf6eee4b64ae954a9dc61e6531a5c475c0; exit=0; EXPECT=matched; output-sha256=0f76bee68975194734f8cfc6b4ad12b785ef6ea9b8e00c256e67340d1c6fbd7c; output-bytes=1387; shell=/bin/sh; cwd=/home/pidaras/roleplay/android; path=398bdce9d9fd/14 entries

- [x] G6: APK uploaded to gofile
  EVIDENCE: Uploaded 2026-12-10 — https://gofile.io/d/eoqw5qzI — simulacrum-1.3.apk, 17,543,963 bytes, sha256 e795325ace6857267d1ca5f62781e8cf31e893817f922438a746ac40887fd06f
