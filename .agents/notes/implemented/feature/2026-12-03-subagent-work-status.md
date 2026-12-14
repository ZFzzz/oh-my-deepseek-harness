# Agent Note: Subagent work status and the unified header entry

Status: implemented

English | [中文](2026-12-03-subagent-work-status.zh.md)

## Problem

The root-session subagent catalog entry appeared only after a child existed, Team mode used a separate header button, and member state was a running/inactive binary with a completed marker. Users could not see a fixed entry with the actual running count against the configured limit, and queued, waiting-for-user, failed, and cancelled members were indistinguishable from idle ones.

## Decision

- One fixed entry serves ordinary delegation and Team mode: `SubagentCatalogAction` always renders for root sessions, and [ui-agent-team](../../../../packages/client/ui-agent-team/README.md) contributes its room navigation to the same dropdown's `conversation.session.header.actions.subagent.footer` slot instead of a separate header action.
- The trigger shows `running/limit` while the Host serves the `subagent` settings section; the limit is the effective `maxActiveSubagents` read through `configForms`, an optional service, so deployments without the settings section keep total-count text.
- The `subagentTiming` projection keeps the latest closed turn's `turn/end` reason kind verbatim in `lastTurnOutcome` (state version 4) instead of a completed boolean. The reason map is merge-extensible, so the fold preserves unrecognized kinds and the client maps them: `error`/`blocked`/`max-tokens` → failed, `aborted`/`interrupted` → cancelled, `completed` → completed, anything else → not running.
- Work status is derived client-side in [ui-subagent](../../../../packages/client/ui-subagent/README.md) from facts that already exist: the live pending-interaction fact and durable `userQuestions` give waiting, pending `inbox` input without a live turn gives queued, and the running bit outranks only settled statuses. No new host status field or session event was added; configured-but-unstarted team roles have no catalog entry and never count as members.

## Alternatives considered

**A global shell-level entry.** A fixed entry outside the session header would need cross-session aggregation of every root's catalog and a new shell slot; the acceptance scope is the session header, catalog membership is per-session projection data, and switching back to a session already restores its state, so the existing header seat carries the fixed entry.

**A new host status field or session event.** Queue, question, and turn-outcome facts already reach the client through the `inbox`, `userQuestions`, and `subagentTiming` projections plus the live pending-interaction fact; a dedicated status field would duplicate them and add a durable event for a pure presentation derivation.

## Consequences

The projection wire field rename is observable by external client plugins; the [upgrade guide](../../../../docs/upgrade-guide/v2.0.0/subagent-timing-outcome/guide.md) names the replacement. The fixed entry changes header ARIA output in every root-session Web recording, and the Team room button moves into the catalog footer, which keeps `dismissCatalog` so a navigating footer action closes the menu it acted in; the affected drivers select the entry by its `Subagents: N total` accessible-name prefix. A blank Session still hides the header actions band, so the fixed entry appears with the first conversation content. External executions still carry no work status, and the limit is unknown without the settings section.
