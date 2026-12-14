---
kind: upgrade-guide
description: "旧版本无法重新打开含有团队选择或审批派单记录的会话。"
---
# 打开使用已保存团队的会话

[English](guide.md) | 中文

## 变更

升级后的应用将团队选择及审批派单写入会话日志。升级前的版本无法打开含这些记录的会话。详见[团队选择](../../../persistence-changes/2026-11-29-applied-agent-team.zh.md)和[审批派单](../../../persistence-changes/2026-11-29-team-dispatch.zh.md)的持久化变更说明。

## 迁移

1. 安装升级后的应用，直接打开已有会话。
2. 应用已保存团队或提交派单审批后，继续用升级后的应用打开该会话。重新打开会话后，在协作室查看团队和派单记录。
