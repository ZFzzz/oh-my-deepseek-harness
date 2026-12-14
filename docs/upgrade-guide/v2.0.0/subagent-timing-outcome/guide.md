---
kind: upgrade-guide
description: "The subagentTiming projection replaces its lastTurnCompleted boolean with the verbatim turn-end reason kind in lastTurnOutcome."
---
# Read subagent turn outcomes from lastTurnOutcome

English | [中文](guide.zh.md)

## Change

The `subagentTiming` session projection, published by `@deepseek-ai/dsh-subagent` and served through Session projection snapshots and list summaries, replaces `lastTurnCompleted?: boolean` with `lastTurnOutcome?: string`. The new field carries the latest closed turn's `turn/end` reason kind verbatim (`completed`, `aborted`, `error`, `blocked`, `max-tokens`, `interrupted`, `forked`, or a plugin-merged kind); it is absent while a turn is open or before one closes. Client plugins that read the old boolean see `undefined` after upgrading. The projection state version rises to 4, so cached rows refold automatically; Session logs are unchanged.

## Migration

1. Replace reads of `projectionValues.subagentTiming.lastTurnCompleted` with `lastTurnOutcome`; normal completion is `lastTurnOutcome === 'completed'`.
2. Treat unrecognized kinds as an unknown settled outcome rather than a failure; the shipped catalog maps `error`, `blocked`, and `max-tokens` to failed, `aborted` and `interrupted` to cancelled, and everything else to not running.
3. Confirm by opening a parent session with a finished child: its catalog row shows the completed status, and a cancelled child shows cancelled instead of not running.
