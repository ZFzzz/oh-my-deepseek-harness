# Diagram Design 技能集成

[English](2026-11-16-diagram-design-skill-design.md) | 中文

## 目标

将本地 `diagram-design` 技能随 DeepSeek Harness Agent 一同交付，使已安装的 Agent 无需依赖源码检出或网络访问，也能创建相同的自包含 HTML、SVG 和 PNG 图表。

## 设计

将完整技能包从 `/Users/zhangfeng/Downloads/diagram-design-main/skills/diagram-design/` 复制到 `packages/preset/agent-preset/skills/diagram-design/`。该技能包仍作为文件系统技能使用：`SKILL.md` 提供模型指令，`references/`、`assets/` 和其他资源文件留在其旁边，供按需读取。现有 `agent-preset` 包已经发布 `skills/`，桌面运行时也包含该包，因此无需新增运行时服务或配置键。

源技能包以普通文件复制，并保留现有 frontmatter 和资源布局。针对该包的测试会验证技能文件存在、渲染后的正文低于结果裁剪阈值，以及技能中列出的每个资源路径均存在。源文件和测试检查通过后，重新构建桌面包。

## 验证

运行 agent-preset 技能测试、相关 build check 和三个未签名桌面打包命令。通过打包运行时清单核对每个发布产物均包含复制的技能资源，并在发布目录记录新的 SHA-256 值。
