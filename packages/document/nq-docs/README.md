---
description: "NQ built-in document processing: read, create, edit, convert, and batch-fill Excel, Word, PowerPoint, and PDF files without external runtimes."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-docs

English | [中文](README.zh.md)

## Summary

This host plugin gives the agent six fixed document tools: `docs_read`, `docs_write`, `docs_edit`, `docs_convert`, `docs_templates`, and `docs_batch_fill`. It reads xlsx/xls/docx/pptx/pdf into bounded text, authors and edits Office files through exceljs and OOXML zip rewrites, converts Office documents to PDF with a structured quality summary when the deployment mounts the office-to-pdf provider, and fills `{{field}}` templates from Excel data rows into numbered deliverable files. Every path goes through the shared filesystem seam, so sandbox policy and write-intent guards apply exactly as for the text file tools.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` and `nq-headless` bundles already mount this plugin; no config is required. The defaults read documents up to 20 MiB (`maxInputBytes`) and render at most 20,000 characters per read (`maxChars`); both are configurable on the loader row.

Templates are scanned from the workspace `templates` directory (`templatesDir`), batch outputs default to `deliverables` (`deliverablesDir`), one batch accepts at most 500 data rows (`maxBatchRows`), and one listing returns at most 50 templates (`maxTemplates`); all four are configurable on the loader row.

| Tool | What it does |
| --- | --- |
| `docs_read` | Extract sheets/ranges, Word paragraphs and tables, slide text and notes, or PDF page text (`pages: "1-3"` or `"2,5"`). |
| `docs_write` | Create xlsx/docx/pptx from a typed spec; refuses to replace an existing file unless `overwrite: true`. |
| `docs_edit` | Targeted in-place edits: cell/sheet operations, text replacement, appended paragraphs or slides. |
| `docs_convert` | Office-to-PDF through the mounted office-to-pdf provider, plus a quality summary (pages, empty pages, overflow risk, leftover placeholders); typed `conversion-unavailable` error without it. |
| `docs_templates` | List the templates directory (docx/xlsx/pptx, recursive) with each template's `{{field}}` names, or read one template's fields and bounded content; unreadable templates are listed with a typed error. |
| `docs_batch_fill` | Fill one template per Excel data row (.xlsx/.xls with a header row) and write numbered `NN-label.ext` files to the output directory; validates every row before writing (`missing-fields`) and never overwrites the inputs. |

<a id="understand-the-implementation"></a>
## Understand the implementation

Reading uses exceljs (xlsx), SheetJS (legacy xls), fast-xml-parser over the OOXML parts (docx/pptx), and the pdfjs-dist Node legacy build (pdf). Authoring and edits rewrite only the affected zip parts through fflate, preserving unrelated content; binary writes replicate the confining filesystem's fence (per-call policy, read-only refusal, workspace containment, write-intent guard) and map denials to the shared `[sandbox: …]` vocabulary. All parsing libraries already exist in the lockfile; the plugin adds no external runtime dependency.

Template fields are the unique `{{name}}` placeholders across Word body/headers/footers, PowerPoint slides, and Excel string cells; filling replaces them right-to-left across split runs without touching unrelated XML. Batch fill validates all rows against the template fields before any write, fences every output target up front, and presents the produced files as turn deliverables when the agents service is mounted. The conversion quality summary re-parses the produced PDF with pdfjs and reports page count, empty pages, text items outside the page box, and leftover placeholders.

<a id="model-experience"></a>
## Model Experience

### Tool schemas

#### What the model sees

The six fixed tool schemas documented in the [NQ docs catalog section](../../../docs/tool-catalog.md#deepseek-aidsh-nq-docs): `docs_read`, `docs_write`, `docs_edit`, `docs_convert`, `docs_templates`, and `docs_batch_fill`, each with a typed output schema and a bounded text render; under a confining filesystem the four mutating tools (`docs_write`, `docs_edit`, `docs_convert`, `docs_batch_fill`) additionally advertise `sandbox_permissions` and `justification`, and denials render the shared `[sandbox: …]` marker plus the same-turn escalation hint.

#### Token effect

Tool descriptions and parameter docs are constant per composition; read results are capped by `maxChars` (default 20,000 characters) with a `truncated` flag, write/edit results render one short confirmation line, and batch-fill results list at most ten output paths plus a remainder count, so document content never floods the context unbounded.

#### KV Cache effect

The tool set is fixed at mount and independent of session state, so request prefixes stay stable across turns; switching between sandboxed and unsandboxed deployments changes the advertised escalation fields once at composition time, not mid-session.

## Known Limitations and Deferred Work

- Legacy `.xls` is read-only; `.doc`/`.ppt` are only accepted by `docs_convert`, and PDF cannot be edited.
- OOXML edits preserve unrelated parts but do not retain tracked changes, comments, or macro payloads beyond the untouched zip entries.
- Placeholder syntax is fixed to `{{field}}`; PowerPoint notes and Excel formula cells are not filled, and batch data sources must be Excel sheets.
- The conversion quality summary is heuristic: overflow compares text-item boxes against the page box, and image-only pages report no text or placeholders.
- PDF extraction reads the text layer only; scanned documents need OCR, which is out of scope.
- Office-to-PDF conversion requires the deployment LibreOffice kit; missing fonts are reported, not installed.

<a id="dev-note"></a>
### Dev Note

Tests exercise the document tool round-trips, batch template filling (including the sandboxed deployment), and the conversion quality summary against temporary files.
