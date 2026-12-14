---
kind: upgrade-guide
description: The Nous·Quest composer replaces the Purge rewind button with manual context compaction.
---

# Manual context compaction in the composer

English | [中文](guide.zh.md)

## Change

The Nous·Quest composer used to offer the Purge rewind action beside its model selector. The composer now offers Compact context in that position. This action summarizes older context for subsequent model requests and preserves the draft. The separate conversation rewind plugin remains available.

## Migration

1. Open an idle conversation. Use Compact context beside the model selector or enter `/compact` to summarize the current conversation.
2. Check the command result in the conversation. To change automatic compaction, update the threshold under Settings → General.
