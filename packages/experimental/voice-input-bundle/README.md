---
description: "Enable experimental speech input from the plugin manager."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-voice-input-bundle

English | [中文](README.zh.md)

## Summary

This optional bundle composes a speech Service Definition, local SenseVoice provider, authenticated Remote and browser microphone control. Desktop installations no longer ship it; the source stays in the repository for custom profiles.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Desktop installations no longer ship this bundle or its native runtime; the [removal guide](../../../docs/upgrade-guide/v1.0.1/voice-input-removed/guide.md) records the change. To use it, run from source with a custom profile that mounts the four voice rows from this package's `cordis.patch.yml` and provides `sherpa-onnx-node` with the matching platform native runtime. Once mounted, the microphone button beside Send opens model preparation on first use: Download and prepare fetches revision-pinned model files, verifies SHA-256 hashes, and caches them under `~/.dsh/speech-to-text/sensevoice`. Click the microphone to record, then Stop to insert a transcript. Disabling the rows cancels active work; cached assets remain on disk.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

The static `cordis.patch.yml` adds the four voice rows, selects `sensevoice-local` as the default recognizer and supplies the provider cache directory with `dshHomePath`. The bundle is retired from shipped installations; only custom profiles compose its rows. The browser contribution owns its generated Remote mount; stable API Remotes do not import experimental code.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[Voice input subsystem](../../../docs/subsystems/voice-input.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as recordings and preparation remain outside model requests; ordinary user submission owns any later text.

#### KV Cache effect

No direct effect; ordinary submission owns the message content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The initial bundle supplies one local recognizer. Additional providers register with the same service under distinct ids; cloud recognition requires an explicit new provider and credential configuration. The bundle does not add a model tool or change the agent loop.
- Desktop installations no longer include `sherpa-onnx-node` or its platform native runtime. A custom profile that mounts this bundle must provide the native runtime separately; the models downloaded by Download and prepare are unaffected.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details — click to expand</summary>

None.

</details>
