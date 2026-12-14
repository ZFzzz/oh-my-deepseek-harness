# @deepseek-ai/dsh-nq-pet

English | [中文](README.zh.md)

## Summary

NQ's managed desktop pet plugin (vendored dsh-pet 0.4.9). A blue maid stays in the upper-right corner of the interface. You can drag her, feed her, play with a Rubik's Cube, let her nap, or chat with her. The context menu offers balance, weather, to-dos, musings, chat, illustrations, sleep, actions, and display position, plus a one-click Close Pet action. Right-click the desktop pet and choose Pet Size… to enter an integer scale from 30% to 300%; 100% is the default. This changes only that pet's size, not its skin or actions. Available screen space limits the rendered size. The Pet Configuration page still controls size, position, and model; data is stored only in the local profile directory.

## Known Limitations and Deferred Work

- Online text-to-speech (TTS) depends on `@andresaya/edge-tts` (GPL-3.0-only), which is not included in distributions. Speech reports an error and falls back to silence; other features are unaffected. Confirm GPL compliance before restoring the dependency for speech use.
- Pet Size… applies to the system desktop pet. A pet shown only inside the app can be resized from Pet Configuration.
- Pet configuration is stored in the profile user layer (`main-config.jsonc`); upgrades do not overwrite user settings.

Enable the built-in Lulu or Lumei in Pet Configuration to see the original character animations. Clicking a pet plays the responses configured for its current skin in sequence; dragging loops a kicking animation. If an older Nianqi skin pack is installed locally, right-click the pet and choose Original Art under Switch Skin. Each pet saves its selection separately.
