---
kind: upgrade-guide
description: Nous·Quest no longer creates a daily inspection task by default.
---
# Retire the default daily inspection

English | [中文](guide.zh.md)

## Change

The Nous·Quest web and desktop profile no longer creates a daily inspection. On startup, it removes a stored inspection whose title, prompt, daily time, time zone, and target match the shipped default. Existing conversations stay available.

## Migration

1. Open **Automation tasks** and check the task list. If you edited the old inspection and want to remove it, select it and choose **Delete task** in the detail toolbar.
2. To opt in to a daily inspection, set `enabled: true` on the `nq-heartbeat` row in your profile patch and restart. Confirm that the task appears in **Automation tasks**.
