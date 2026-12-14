---
kind: upgrade-guide
description: "subagentTiming 投影以 lastTurnOutcome 原文记录轮次结束原因类型，取代 lastTurnCompleted 布尔值。"
---
# 从 lastTurnOutcome 读取子代理轮次结果

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-subagent` 发布、经 Session 投影快照与列表摘要提供的 `subagentTiming` 投影，将 `lastTurnCompleted?: boolean` 替换为 `lastTurnOutcome?: string`。新字段原文携带最近已结束轮次的 `turn/end` 原因类型（`completed`、`aborted`、`error`、`blocked`、`max-tokens`、`interrupted`、`forked` 或插件合并的类型）；轮次未结束或尚无已结束轮次时缺席。升级后，读取旧布尔值的客户端插件会得到 `undefined`。投影 state 版本升至 4，缓存行自动重折叠；Session 日志不变。

## 迁移

1. 将 `projectionValues.subagentTiming.lastTurnCompleted` 的读取替换为 `lastTurnOutcome`；正常完成即 `lastTurnOutcome === 'completed'`。
2. 将无法识别的类型视为未知的已结算结果，而非失败；随附目录将 `error`、`blocked`、`max-tokens` 映射为失败，`aborted`、`interrupted` 映射为已取消，其余映射为未运行。
3. 验证：打开一个有已完成子会话的父会话，其目录行显示已完成状态；被取消的子会话显示已取消而非未运行。
