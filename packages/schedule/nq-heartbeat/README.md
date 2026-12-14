---
description: "NQ daily heartbeat for users and maintainers who want one bounded daily inspection reminder seeded over the Host Schedule service, plus bounded alerts for schedule deliveries that stay unacknowledged."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-heartbeat

English | [中文](README.zh.md)

## Summary

This NQ package seeds one daily inspection task through the Host Schedule service. The task carries a bounded read-only Chinese inspection prompt and delivers each occurrence to a fresh Session, so inspections run beside the person's chats. While seeding is enabled, a task with the configured title prevents another one from being created on startup. The package registers no tool and no prompt section of its own. A failure watchdog independent of the seeding switch scans the Schedule catalog and reports overdue unacknowledged deliveries as one aggregated host-log warning, with an optional notification-gateway push.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin after the Schedule service. The NQ web profile sets `enabled: false` and keeps failure alerts enabled. With seeding enabled, the task appears in the schedule panel where it can be paused, edited, or deleted.

### Minimal configuration

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Seed the daily task. `false` retires the shipped default inspection |
| `title` | `nousquest 每日巡检` | Task title and idempotency marker across host restarts |
| `time` | `09:00` | Local wall-clock time, `HH:mm` or `HH:mm:ss` |
| `timeZone` | `Asia/Shanghai` | Explicit IANA zone accepted by Schedule |
| `prompt` | bounded inspection text | Instruction delivered at each occurrence |
| `agentPreset` | omitted | Preset of each created inspection Session; omission uses the default |
| `cwd` | omitted | Project directory of each created Session; omission uses the Host directory |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

### Failure alerts

The watchdog runs even when `enabled: false` stops seeding. Each scan reports active tasks whose next occurrence is overdue past the grace window without an execution in flight or a delivery floor still in the future; one aggregated warning lists at most `maxTasksPerAlert` tasks and counts the rest. A per-task cooldown bounds repetition, and a task that recovers and later fails again alerts immediately.

| Field | Default | Meaning |
|---|---|---|
| `failureAlerts.enabled` | `true` | Run the watchdog; `false` disables failure alerts without touching seeding |
| `failureAlerts.scanIntervalMs` | `60000` | Catalog scan period in milliseconds; at least 1000 |
| `failureAlerts.graceMs` | `300000` | How long an occurrence may stay unacknowledged before it counts as failed |
| `failureAlerts.cooldownMs` | `21600000` | Minimum spacing between repeated alerts for one persistently failing task |
| `failureAlerts.maxTasksPerAlert` | `5` | Largest number of tasks listed in one alert, 1 through 50 |
| `failureAlerts.gateway.target` | empty | Gateway URL receiving one JSON note per alert; empty keeps alerts host-log only |
| `failureAlerts.gateway.credentialsFile` | empty | Path of a mode-0600 JSON file holding `{user, password}` or `{authorization}` |
| `failureAlerts.gateway.headers` | `{}` | Extra request headers; an explicit `authorization` header wins over the credentials file |

With a gateway target configured, each alert also posts one JSON `{title, body, type}` note, following the same convention as [nq-notify-me](../../bundle/nq-notify-me/README.md). A successful credential read is cached until the gateway answers 401 or 403, then re-read once for a single retry; a bare `authorization` token becomes a bearer token, and a value naming its own scheme passes through. Gateway failures are log-only and never interrupt the watchdog.

### Lifecycle

- First start with an empty schedule creates the task once and awaits the durable write.
- Later starts find the stored title and do nothing, so restarts never duplicate it.
- Deleting the task in the schedule panel re-seeds it on the next host start.
- Renaming the stored task keeps the renamed task untouched and seeds the configured title beside it.
- Setting `enabled: false` stops seeding and removes an existing inspection that matches the shipped default. Edited or custom inspection tasks can be removed from their task details. Existing conversations stay available.

<a id="understand-the-implementation"></a>
## Understand the implementation

The plugin declares `inject: ['schedule']` and seeds inside an async `apply`, so activation completes only after the task exists or was already present. It reads `schedule.catalog()` and compares stored titles before calling `schedule.create` with a `daily` timing and a `new` target; the Schedule service owns persistence, timers, and delivery. `HH:mm` input is normalized to the `HH:mm:ss` spelling the Schedule domain requires, and the config pattern rejects malformed wall-clock times before activation.

The watchdog starts in `apply` before the seeding switch and lives in one `ctx.effect` holding an unref'd interval. A scan reads `schedule.catalog()`, filters overdue entries, prunes recovered or cooled-down cooldown records, and writes one `ctx.logger.warn` line; the optional gateway POST mirrors the dsh-notify-me delivery convention with a 15-second timeout and `redirect: 'error'`. Disposing the host stops the interval and drops any in-flight scan.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the Schedule service, which delivers the seeded inspection prompt to a fresh Session at each occurrence.

#### KV Cache effect

The seeder registers no tool or prompt section in any existing Session, so mounting it leaves request prefixes unchanged; each delivered inspection starts its own Session whose preset owns the prefix.

## Known Limitations and Deferred Work
<a id="known-limitations-and-deferred-work"></a>

- The inspection prompt is a fixed default; per-project inspection templates are deferred.
- Delivery requires the Schedule service and a Session controller; headless-only compositions without Schedule cannot mount it.
- The default prompt assumes the NQ memory and jobs packages for its memory and task sections; without them those sections report nothing found.
- Schedule records only successful deliveries, so the watchdog infers failure from an occurrence that stays overdue and unacknowledged; a dispatch failure itself is only a `schedule:` host-log warning.

<a id="dev-note"></a>
### Dev Note

Real-composition tests boot the Schedule harness over in-memory storage with fake timers; they verify seeding, restart idempotency, delete-then-reseed, disabled mode, config pass-through, malformed-time rejection, and renamed-task behavior. Failure-alert tests cover aggregation, cooldown and recovery, gateway headers and credential rotation, unreadable credentials, execution and delivery-floor skips, scan overlap, and disposal.
