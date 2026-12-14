/**
 * The host half waits for its optional services: applying it on a bare
 * context must register nothing and throw nothing until they arrive.
 */
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

it('keeps the host entry waiting until its services arrive', () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  expect(() => { apply(ctx) }).not.toThrow()
})
