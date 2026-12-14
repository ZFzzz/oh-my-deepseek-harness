---
kind: upgrade-guide
description: The nq-web and nq-headless bundles no longer mount the NQ code review engine, panel, and OCR runtime.
---

# NQ code review removed

English | [中文](guide.zh.md)

## Change

The `nq-web` and `nq-headless` bundles previously inserted the `nq-code-review` host row, and `nq-web` also inserted the `ui-code-review` panel row. The next release removes both rows and the `@deepseek-ai/dsh-nq-code-review` and `@deepseek-ai/dsh-client-ui-code-review` dependencies from these bundles, so the `code_review_start` and `code_review_status` tools and the Code review sidebar page are no longer available in the Web and Desktop surfaces or the NQ headless profile. The OCR runtime (`@alibaba-group/ocr-*`) existed only as a code review dependency and leaves the shipped runtime with it. The source packages stay in the repository for a later restoration. Review report files written by earlier runs remain on disk unchanged.

## Migration

1. Delete overrides that target the row ids `nq-code-review` or `ui-code-review` from `$DSH_HOME/profiles/<name>/cordis.patch.yml` and any `--patch` overlay; composition warns about overrides whose row no longer exists.
2. Start `dsh` or Desktop once with each affected profile. Confirm the sidebar no longer shows Code review and startup logs contain no patch warning naming `nq-code-review` or `ui-code-review`.
3. Keep previously exported Markdown/JSON report files if you still need them; nothing else is removed from user data.
