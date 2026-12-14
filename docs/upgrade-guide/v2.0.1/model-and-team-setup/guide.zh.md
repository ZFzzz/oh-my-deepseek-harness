---
kind: upgrade-guide
description: "升级后配置供应商 API Key 并启用团队协作。"
---

# 配置模型与团队协作

[English](guide.md) | 中文

## 变更

发布配置默认不选模型。可在模型设置中添加 DeepSeek API 供应商，配置 API Key 后即可使用其模型。DeepSeek 账号模型、登录和额度入口已移除。DeepSeek 网络搜索也需要 API Key。

在安装了团队协作能力的配置中，关闭团队协作会从该会话卸载 `subagent` 工具。

## 迁移

1. 在「设置 → 模型」添加供应商，填写 API Key，然后在输入区选择可用模型。发送一条消息确认模型可用。
2. 如需 DeepSeek 网络搜索，将 Key 保存为 `DEEPSEEK_API_KEY`，或使用搜索供应商配置指定的凭据引用。原有账号登录凭据无法授权模型或搜索请求。
3. 在需要委派的会话中启用团队协作。确认协作室可用后，再要求 Agent 委派任务。
