# Nous·Quest Brand Specification

English | [中文](NOUS_QUEST_BRAND.zh.md)

This document defines the user-facing brand of Nous·Quest: the wordmark, the logo system, the startup experience, and the copy tone. It complements, and never replaces, the upstream [DeepSeek Harness brand asset usage guidelines](BRAND_GUIDELINES.md); the upstream trademark rules still govern every reference to DeepSeek Harness.

## Wordmark

- The product name is **Nous·Quest**, written with the middle dot `·` (U+00B7). Do not write "NousQuest", "Nous Quest", or "nous quest" in user-facing copy.
- Technical identifiers stay upstream: the CLI is `dsh`, packages keep the `@deepseek-ai/dsh-*` scope, NQ bundles keep the `nq-*` prefix, and data lives under `~/.dsh`. Never rename technical ids for branding.
- When describing the relationship to upstream, follow `BRAND_GUIDELINES.md`: "built on DeepSeek Harness" is fine; using the DeepSeek Harness trademark as a product name is not.

## Logo system

The logo is an ink-line silhouette: an open ink circle with a dawn-gradient dot and an outward arrow, on a deep-night rounded square. The open circle reads as a horizon; the arrow reads as the quest leaving it.

| Role | Color | Usage |
| --- | --- | --- |
| Night | `#0D1526` | Logo background, dark surfaces |
| Ink | `#EAE3D2` | Circle stroke, primary light-on-dark lines |
| Dawn | `#E8993F` → `#F6CB5C` | Dot and arrow gradient, warm accents only |

Canonical assets (do not redraw or recolor them):

| Surface | Asset |
| --- | --- |
| Desktop app icon | `apps/desktop/resources/icon.svg` (PNG/ICO derivatives beside it) |
| Web logo | `apps/web/public/logo.svg` |
| Web favicons | `apps/web/public/favicon.svg`, `apps/web/public/favicon-dark.svg` |
| Web app icons | `apps/web/public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` |

Rules: keep the rounded-square background for app icons; use the dark favicon variant on dark browser chrome; preserve clear space of at least one quarter of the icon width; never stretch, rotate, or add effects to the silhouette.

## Startup experience

- The `nq-startup-screen` bundle shows the text wordmark during boot; the voice stays the platform-native voice, not a custom branded TTS.
- The `nq-boot-animation` bundle owns the boot motion. Keep it short and skippable, and honor `prefers-reduced-motion` with a static wordmark fallback in any new motion surface.
- Both bundles are toggleable in settings; branding must never block the first usable screen.

## Copy tone

- Chinese-first: every user-facing string ships a Chinese locale entry first, then English.
- Calm, concise, technical. State what happened and what to do next; no marketing exclamation, no anthropomorphic hype.
- English copy uses sentence case ("Settings", "Send failed", not "Settings Center Pro").
- Errors are actionable Chinese with a next step: retry, switch model, or view the raw error.
- Product surfaces say Nous·Quest; logs, package names, and error codes may say dsh.

## Naming boundaries

- New NQ-managed bundles use the `nq-` prefix; vendored upstream plugins keep their `dsh-` names and record provenance under `upstream/provenance.json`.
- Skills distribute through the ClawHub skill store; compiled plugins distribute through a plugin-market index or a Git repository. Both keep the Nous·Quest wordmark in their store listings.
- The final logo art direction is confirmed by the product owner; until then the assets above are the single source of truth.
