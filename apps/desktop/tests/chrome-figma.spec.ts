/** Figma's read-only node API is the source of frame parameters. */
import { expect, it, vi } from 'vitest'
import { readFigmaDesign } from '../src/chrome-figma.ts'

it('reads the exact selected node with vector paths and preserves children', async () => {
  const response = { nodes: { '1:2': { document: { type: 'FRAME', children: [{ type: 'TEXT', style: { fontSize: 14 } }] } } } }
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(response))
  await expect(readFigmaDesign('FileKey', '1:2', ' test-token ', send)).resolves.toEqual({ ok: true, source: JSON.stringify(response) })
  const [url, init] = send.mock.calls[0]!
  expect(String(url)).toBe('https://api.figma.com/v1/files/FileKey/nodes?ids=1%3A2&geometry=paths')
  expect(init).toMatchObject({ headers: { 'X-Figma-Token': 'test-token' }, redirect: 'error' })
})

it('reports missing authorization, absent nodes and oversized responses without partial data', async () => {
  const send = vi.fn<typeof fetch>()
  await expect(readFigmaDesign('FileKey', '1:2', '', send)).resolves.toEqual({ ok: false, code: 'figma-not-configured' })
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(new Response('credential details', { status: 403 }))
  await expect(readFigmaDesign('FileKey', '1:2', 'token', send)).resolves.toEqual({ ok: false, code: 'figma-denied' })
  send.mockResolvedValueOnce(Response.json({ nodes: { '1:2': null } }))
  await expect(readFigmaDesign('FileKey', '1:2', 'token', send)).resolves.toEqual({ ok: false, code: 'figma-node-missing' })
  send.mockResolvedValueOnce(Response.json({ nodes: { '1:2': { document: { value: 'x'.repeat(256 * 1024) } } } }))
  await expect(readFigmaDesign('FileKey', '1:2', 'token', send)).resolves.toEqual({ ok: false, code: 'figma-too-large' })
})
