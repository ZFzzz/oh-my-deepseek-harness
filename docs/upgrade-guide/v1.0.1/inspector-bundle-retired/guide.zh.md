---
kind: upgrade-guide
description: 检查器可选组合包离开安装依赖，已启用的 profile 会自动将其移除。
---

# 检查器组合包退役

[English](guide.md) | 中文

## 变更

安装此前在插件管理器的 More 列表中提供可选组合包 `@deepseek-ai/dsh-experimental-inspector-profile`；启用它会把它追加进 `dsh.profile.bundles`，并插入 `experimental-inspector`、`session-inspector`、`client-ui-stats` 行。下一版本将该组合包从安装依赖链与可选组合包列表中移除，插件页不再提供它。加载 profile 时会从 `dsh.profile.bundles` 中移除 `@deepseek-ai/dsh-experimental-inspector-profile` 并回写 `package.json`；清单中的其他字段保持不变。检查器源码包仍保留在仓库中。

## 迁移

1. 用每个受影响的 profile 启动一次 `dsh`；无需手动编辑。由其他工具写出的 profile 目录须自行从 `dsh.profile.bundles` 中删除该条目。
2. 从 `cordis.patch.yml` 或 `--patch` overlay 中删除以行 id `experimental-inspector` 或 `session-inspector` 为目标的覆盖；这些行已不存在。NQ Web 的统计页不受影响：其 `ui-stats` 行属于 `nq-web`，而非本组合包。
3. 确认：`dsh.profile.bundles` 不再列出该组合包，启动不再报告无法解析的 profile 组合包，插件页不再显示 Inspector Profile 条目。
