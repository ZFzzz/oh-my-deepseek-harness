# Diagram Design skill integration

English | [中文](2026-11-16-diagram-design-skill-design.zh.md)

## Goal

Ship the local `diagram-design` skill with the DeepSeek Harness agent so an installed agent can create the same self-contained HTML, SVG, and PNG diagrams without depending on the source checkout or network access.

## Design

Copy the complete skill bundle from `/Users/zhangfeng/Downloads/diagram-design-main/skills/diagram-design/` into `packages/preset/agent-preset/skills/diagram-design/`. The bundle remains a filesystem skill: `SKILL.md` supplies the model instructions and its `references/`, `assets/`, and other resource files remain beside it for on-demand reads. The existing `agent-preset` package already publishes `skills/`, and the desktop runtime includes that package, so no new runtime service or configuration key is required.

The source bundle is copied as regular files with its existing frontmatter and resource layout. A focused package test will verify that the skill is present, its rendered body remains below the result-pruner threshold, and every resource path named by the skill exists. The desktop packages are rebuilt after the source and test checks pass.

## Verification

Run the agent-preset skill tests, the relevant build check, and the three unsigned desktop packaging commands. Verify that each release artifact contains the copied skill resources through the packaged runtime inventory and record fresh SHA-256 values in the release directory.
