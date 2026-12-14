---
kind: upgrade-guide
description: Desktop and Web installations no longer ship the voice input bundle or the sherpa-onnx native runtime.
---

# Voice input removed

English | [中文](guide.zh.md)

## Change

The `nq-web` bundle previously inserted four voice rows (`speech-to-text`, `speech-to-text-sensevoice`, `api-speech-to-text`, `ui-voice-input`), and the `@deepseek-ai/dsh` meta package depended on `voice-input-bundle`. The next release removes the four rows and the bundle dependency, and moves `voice-input-bundle` from the optional to the retired bundle list, so boot strips it from existing profiles automatically. The microphone button beside Send disappears from the Web and Desktop surfaces. `sherpa-onnx-node` and its platform native runtime (about 22 MB on Windows, with matching reductions on macOS) leave the shipped runtime on all three desktop targets because nothing else depends on them. The source packages stay in the repository for custom profiles. The optional `liveshare` bundle keeps its `api-speech-to-text` dependency but loses the local transcription provider in shipped installations. Model files cached under `~/.dsh/speech-to-text/sensevoice` remain on disk unchanged.

## Migration

1. Delete overrides that target the row ids `speech-to-text`, `speech-to-text-sensevoice`, `api-speech-to-text`, or `ui-voice-input` from `$DSH_HOME/profiles/<name>/cordis.patch.yml` and any `--patch` overlay; composition warns about overrides whose row no longer exists.
2. Start `dsh` or Desktop once with each affected profile so boot retires the stale `voice-input-bundle` entry. Confirm the microphone button is gone and startup logs contain no patch warning naming the four voice rows.
3. Keep the cached model directory if you plan to mount the bundle again from a custom profile; nothing else is removed from user data.
