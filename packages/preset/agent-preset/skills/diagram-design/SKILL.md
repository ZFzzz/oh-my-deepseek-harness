---
name: diagram-design
description: Create branded architecture, IT current-state, flowchart, sequence, state machine, ER/data model, timeline, swimlane, quadrant, radar, loop, nested, tree, org chart, layer stack, Venn, pyramid/funnel, bar, line, Gantt, scatter, high-level, process, medallion, data-flow, DP integration, or DP security matrix diagrams as standalone HTML/SVG/PNG. Redraw Drawio or Mermaid sources, onboard brand tokens, and add accessible semantic patterns or sketch styling.
license: MIT
metadata:
  version: "2.4"
---

# Diagram Design

In Nous·Quest, `/diagram-design` is a chat skill. Follow the loaded instructions and resolve references against the skill resource directory. Do not look for or run a `diagram-design` terminal executable. Terminal commands branded `diagram-design` inside gallery examples are illustrative.

Create self-contained HTML files with inline SVG and CSS using the editorial design system in `references/style-guide.md`. Keep the diagram technically complete and easy to scan: remove nodes and connections that do not carry distinct information, use coral only for one or two focal elements, and use orthogonal connectors with visible labels.

## Before the first diagram

Check the project root for a `.diagram-design` marker and follow `references/profiles.md` when it exists. Otherwise inspect `references/style-guide.md`. If it still has the shipped paper `#f5f5f5`, ink `#2d3142`, and atomic-tangerine accent, pause and ask whether to customize from a website, an installed skill, a local design system, pasted tokens, the default skin, or a saved profile. Never overwrite the installed working copy when loading a profile. Offer to save customized tokens as a named profile.

## Choose and plan

Use a visual diagram only when it teaches more than prose, a table, or bullets. Choose the semantic pattern first when the diagram expresses behavior, state, enforcement, or risk; read `references/semantic-patterns.md`. Then choose one visual type and always read the matching type reference file under `references/` before drawing:

- architecture or high-level for components and connections
- IT current-state for a legacy landscape
- flowchart for decisions
- sequence for time-ordered messages
- state machine for states and guarded transitions
- ER/data model for entities and relationships
- timeline for events in time
- swimlane or process for cross-functional handoffs
- quadrant, radar, bar, line, Gantt, or scatter for quantitative views
- loop, nested, tree, org chart, layer stack, Venn, or pyramid/funnel for their corresponding relationships
- medallion, data-flow, DP integration, or DP security matrix for data-platform views

Before rendering, state the selected type, semantic pattern if any, size preset, and the simplifications required by the complexity budget. Skip that pause only when the request already fixes type, size, and content exactly. Use `references/animation.md` only when motion is requested or materially clarifies ordered change; static is the default.

## Rendering rules

Use semantic tokens from `style-guide.md`: paper background, ink for primary text and strokes, muted/soft for secondary content, rule colors for hairlines, accent for one or two focal elements, and link for external/API arrows. Use Geist for names, Geist Mono for ports/URLs/fields, and Instrument Serif only for titles and editorial callouts. Do not use dark neon themes, blanket monospace, shadows, excessive rounded cards, generic equal-width grids, diagonal connectors, overlapping routes, or labels touching lines. Fan multiple connections along an edge with distinct attach points, mask labels without covering node borders, and reroute connectors around intervening boxes.

Keep outputs self-contained and usable at the requested size. Put the final artifact in the requested path, and include a short note naming the selected type, assumptions, and any omitted detail. For Drawio or Mermaid input, preserve the source as a reference and redraw it in the selected editorial layout; use `references/primitive-icons.md`, `primitive-annotation.md`, `primitive-terminal.md`, or `primitive-sketchy.md` only when needed.

## Full reference

`references/diagram-design-guide.md` contains the complete upstream workflow and detailed rules. Read it when the task needs a rule or visual type beyond this entrypoint. The remaining `references/` files, `assets/`, and `scripts/` are part of this skill bundle and must stay beside `SKILL.md` so the skill works offline.
