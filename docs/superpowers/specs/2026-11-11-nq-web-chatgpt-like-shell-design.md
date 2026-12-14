# NQ web ChatGPT-like shell design

English | [中文](2026-11-11-nq-web-chatgpt-like-shell-design.zh.md)

## Goal

Reshape the DSH Web shell into a persistent global navigation rail, a project/session list column, and a conversation column. The layout follows the approved three-column target without copying ChatGPT assets or hard-coded product styling.

## Approved structure

```text
shell.rail | sidebar.workspaces | conversation/main | optional rightbar
```

- `shell.rail` is a fixed 56px global navigation column owned by the frame.
- `sidebar` becomes the project/session list; closed means width 0, not a second icon rail.
- The main panel keeps existing conversation and global panel behavior.
- The right panel keeps its existing presentation contract.

## User experience

- The rail hosts brand, pinned global panels, the More menu, footer actions, and Settings.
- The project column hosts New Chat, the existing workspace/session browser, and project group affordances.
- Workspace grouping, search, archive, pinning, rename, drag ordering, and access rules remain in `ui-workspace`.
- Collapsing the project column keeps the rail visible.
- Narrow viewports keep the rail and present the project list as an overlay drawer.
- Focus order is rail, project list, session rows, conversation, composer.

## Visual system

- Use DSH theme aliases and existing component tokens only.
- Rail: 56px wide, centered 24px glyph targets, selected state with theme emphasis.
- Project column: 320-424px adjustable, default 344px; compact project headers and session rows.
- Conversation: approximately 760px centered reading width; user messages may use a light bubble; assistant text remains a lightweight reading block; tool process stays collapsed by default.
- Composer: 20-24px radius, left tool/attachment entry, right model and send controls.

## Implementation boundary

- `ui-layout`: add the rail track and `shell.rail` slot; adjust column geometry and drawer handling.
- `ui-sidebar`: add `NavigationRail`; reduce `SidebarRoot` to the project/session shell; retain slot contracts and callbacks.
- `ui-workspace`: adapt presentation only; retain its APIs and browser behavior.
- `ui-chat` / `ui-conversation`: presentation-only reading and composer refinements.
- No changes to agent loop, session protocol, workspace APIs, or tool execution.

## Verification

- Focused tests for layout, sidebar, workspace, chat, and conversation.
- Whole-repository typecheck and web build.
- Generated catalog, module graph, dependency, product-use, and translation checks.
- Visual smoke test for expanded/collapsed project list, drawer, rightbar, light/dark themes, and keyboard navigation.

## Deferred

- Filesystem tree in the project column.
- Office, finance, terminal, LSP, or persona integration.
- Any replica of ChatGPT proprietary assets.
