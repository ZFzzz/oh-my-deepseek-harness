/**
 * The bundled DSH Market official index: Nous·Quest bundles published on
 * npm, generated from registry metadata by scripts/gen-dsh-market.mjs. Served
 * as the built-in `dsh-market:official` source; never fetched from the network.
 * @module @deepseek-ai/dsh-plugin-market/dsh-market-index
 */
import type { MarketIndex } from '@deepseek-ai/dsh-plugin-market-index'

/** The validated format-1 official index document. */
export const DSH_MARKET_INDEX: MarketIndex = {
  'format': 1,
  'title': {
    'en': 'DSH Market',
    'zh': 'DSH 官方市场',
  },
  'description': {
    'en': 'Official Nous·Quest plugins published on npm.',
    'zh': 'Nous·Quest 官方插件，发布于 npm。',
  },
  'metadata': {
    'categories': {
      'core': {
        'title': {
          'en': 'Core Runtimes',
          'zh': '核心运行时',
        },
      },
      'agent': {
        'title': {
          'en': 'Agent Enhancements',
          'zh': '智能体增强',
        },
      },
      'productivity': {
        'title': {
          'en': 'Productivity',
          'zh': '效率与记忆',
        },
      },
      'multimodal': {
        'title': {
          'en': 'Multimodal',
          'zh': '多模态交互',
        },
      },
      'devtools': {
        'title': {
          'en': 'Dev & Debug',
          'zh': '开发与调试',
        },
      },
    },
    'labels': {
      'official': {
        'title': {
          'en': 'Official',
          'zh': '官方',
        },
      },
    },
    'sortKeys': {},
  },
  'plugins': [
    {
      'name': '@deepseek-ai/dsh-base',
      'title': {
        'en': 'Base',
        'zh': '基础核心',
      },
      'description': 'The shared dsh core as a profile bundle: the first patch layer of base-backed profiles, inserting core rows over the empty profile root',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/base',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556346,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449148,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783401,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-web-app',
      'title': {
        'en': 'Web App',
        'zh': 'Web 应用',
      },
      'description': 'The dsh browser-surface bundle: the web patch layer over dsh-base plus the runtime glue plugin (frontend dist serving, bash runtime variables, URL line)',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/web-app',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794557137,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449683,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793784140,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-headless',
      'title': {
        'en': 'Headless',
        'zh': '无界面运行',
      },
      'description': 'The dsh one-shot bundle: a direct core Agent/Session runner over dsh-base with no Host, HTTP, or browser layer',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/headless',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556627,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449243,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783572,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-sdk-app',
      'title': {
        'en': 'Sdk App',
        'zh': 'SDK 应用',
      },
      'description': 'The dsh SDK profile bundle: stdio JSON-RPC serving and process lifecycle over dsh-base',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/sdk-app',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556736,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449386,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783699,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-sdk-minimal',
      'title': {
        'en': 'Sdk Minimal',
        'zh': '极简 SDK',
      },
      'description': 'The standalone minimal SDK profile bundle: JSON-RPC, one DeepSeek adapter, persistent shell, and JSONL sessions',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/sdk-minimal',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556690,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449462,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783641,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-acp-app',
      'title': {
        'en': 'Acp App',
        'zh': 'ACP 应用',
      },
      'description': 'The dsh ACP profile bundle: automation-only JSON-RPC stdio and process lifecycle over dsh-base',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/bundle/acp-app',
      },
      'metadata': {
        'category': 'core',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794555873,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794448497,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793782924,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-subagent-claude-code',
      'title': {
        'en': 'Subagent Claude Code',
        'zh': 'Claude Code 子代理',
      },
      'description': 'One-shot Claude Code subagent provider over the official Agent SDK',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/subagent/subagent-claude-code',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556729,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449409,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783648,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-subagent-codex',
      'title': {
        'en': 'Subagent Codex',
        'zh': 'Codex 子代理',
      },
      'description': 'One-shot Codex subagent provider over the official app-server protocol',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/subagent/subagent-codex',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556919,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449382,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783694,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-ralph-bundle',
      'title': {
        'en': 'Ralph Bundle',
        'zh': 'Ralph 自主循环',
      },
      'description': 'Run explicitly requested repeated work with fresh agents.',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/ralph-bundle',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556486,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449103,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783547,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-auto-review',
      'title': {
        'en': 'Auto Review',
        'zh': '自动代码审阅',
      },
      'description': 'Per-tool LLM authorization review for the Nous·Quest Auto permission preset',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/auto-review',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556435,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449052,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783397,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-cot-translation-bundle',
      'title': {
        'en': 'Cot Translation Bundle',
        'zh': '思维链翻译',
      },
      'description': 'Experimental machine translation of expanded reasoning',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/cot-translation-bundle',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556458,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449021,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783437,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-personalized-recommendations',
      'title': {
        'en': 'Personalized Recommendations',
        'zh': '个性化推荐',
      },
      'description': 'Personalized pages and built-in plugin recommendations offered as cards below answers',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/personalized-recommendations',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556578,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449196,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783756,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-session-titles-bundle',
      'title': {
        'en': 'Session Titles Bundle',
        'zh': '会话标题生成',
      },
      'description': 'Refresh session titles as new human prompts arrive.',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/session-titles-bundle',
      },
      'metadata': {
        'category': 'agent',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556522,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449291,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783684,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-session-search',
      'title': {
        'en': 'Session Search',
        'zh': '会话全局搜索',
      },
      'description': 'Give agents tools to search and read earlier sessions from the current workspace.',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/session-search',
      },
      'metadata': {
        'category': 'productivity',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556606,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449141,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783585,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-badge-skill-bundle',
      'title': {
        'en': 'Badge Skill Bundle',
        'zh': '技能徽章',
      },
      'description': 'Let agents add a “powered by dsh” badge to documents, pull requests, and other outputs.',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/badge-skill-bundle',
      },
      'metadata': {
        'category': 'productivity',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556474,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449010,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783385,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-forge-bundle',
      'title': {
        'en': 'Forge Bundle',
        'zh': 'Forge 工作流',
      },
      'description': 'Experimental change request panel and worktree option for Sessions in Git repositories',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/forge-bundle',
      },
      'metadata': {
        'category': 'productivity',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556436,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449052,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783446,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-voice-input-bundle',
      'title': {
        'en': 'Voice Input Bundle',
        'zh': '语音输入',
      },
      'description': 'Experimental voice input with local SenseVoice; downloads its runtime on first use',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/voice-input-bundle',
      },
      'metadata': {
        'category': 'multimodal',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556622,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449160,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783567,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-cua-bundle',
      'title': {
        'en': 'Cua Bundle',
        'zh': '计算机操作代理',
      },
      'description': 'Optional macOS Computer Use and permission setup',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/cua-bundle',
      },
      'metadata': {
        'category': 'multimodal',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556457,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449047,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783460,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-terminal-bundle',
      'title': {
        'en': 'Terminal Bundle',
        'zh': '持久终端',
      },
      'description': 'Let the agent run long-lived commands in terminals you can watch in the sidebar.',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/terminal-bundle',
      },
      'metadata': {
        'category': 'devtools',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556522,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449161,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783821,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-tool-worktree',
      'title': {
        'en': 'Tool Worktree',
        'zh': 'Git 工作树工具',
      },
      'description': 'Model tool that creates and enters a new Git worktree',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/tool-worktree',
      },
      'metadata': {
        'category': 'devtools',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556604,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449047,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783613,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-inspector-profile',
      'title': {
        'en': 'Inspector Profile',
        'zh': '检查器配置',
      },
      'description': 'Optional Web bundle for raw Session logs and Chat node inspection',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/inspector-profile',
      },
      'metadata': {
        'category': 'devtools',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556505,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449071,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783514,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-liveshare',
      'title': {
        'en': 'Liveshare',
        'zh': '实时共享',
      },
      'description': 'Opt-in LiveShare host bundle: share a Session through a separate Relay at the view or bounded-write tier, with forking and attachment uploads as independent switches',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/liveshare',
      },
      'metadata': {
        'category': 'devtools',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556545,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449313,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783472,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
    {
      'name': '@deepseek-ai/dsh-experimental-plugin-market-bundle',
      'title': {
        'en': 'Plugin Market Bundle',
        'zh': '插件市场',
      },
      'description': 'Experimental custom plugin indexes: a Discover tab that browses and installs bundles from plugin indexes',
      'author': 'DeepSeek AI',
      'repository': {
        'url': 'https://github.com/deepseek-ai/deepseek-harness',
        'directory': 'packages/experimental/plugin-market-bundle',
      },
      'metadata': {
        'category': 'devtools',
        'keywords': [],
        'labels': [
          'official',
        ],
        'sortKeys': {},
      },
      'versions': [
        {
          'version': '0.2.2-rc.3',
          'publishTimestamp': 1794556498,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.2',
          'publishTimestamp': 1794449095,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
        {
          'version': '0.2.2-rc.1',
          'publishTimestamp': 1793783508,
          'source': {
            'type': 'npm',
            'registry': 'https://registry.npmjs.org',
          },
          'engines': {},
        },
      ],
    },
  ],
}
