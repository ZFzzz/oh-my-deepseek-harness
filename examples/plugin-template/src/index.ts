/**
 * Hello template plugin: one model-facing greeting tool with a configurable
 * greeting prefix. Copy this package to start a new Nous·Quest plugin.
 * @module @nq-plugins/hello
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Plugin row name used by profile composition. */
export const name = 'hello'

/** Services this plugin reads; the tools registry owns the registration effect. */
export const inject = ['tools']

/** Validated plugin configuration. */
export interface Config {
  /** Prefix placed before the greeted name. */
  greeting?: string
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  greeting: z.string().default('你好'),
}).default({})

/**
 * Register the `hello` tool for the plugin fiber's lifetime; disposing the
 * fiber unregisters it.
 * @param ctx - plugin context owning the registration effect.
 * @param config - validated greeting configuration.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'hello',
    description: 'Greet a person by name. Use when the user asks for a greeting.',
    parameters: {
      who: { type: 'string', required: true, description: 'Name of the person to greet' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          greeting: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.greeting }],
    },
    async execute(args) {
      return { greeting: `${config.greeting}，${args.who}！` }
    },
    presentCall: args => ({
      card: 'generic', title: `Greet ${args.who}`, kind: 'other',
      rawInput: { who: args.who },
    }),
  }))
}
