/** Offline parsing of self-hosted CODING DevOps merge-request URLs. */
import { describe, expect, it } from 'vitest'
import { parseCodingMergeUrl } from '../src/code-host.ts'

describe('parseCodingMergeUrl', () => {
  it('parses the internal merge request shape', () => {
    expect(parseCodingMergeUrl('https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782')).toEqual({
      origin: 'https://coding.example.com',
      project: 'demo-project',
      repository: 'demo-client',
      number: 396782,
      url: 'https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782',
    })
  })

  it('accepts a trailing slash, query, and hash', () => {
    expect(parseCodingMergeUrl('https://host.example/p/proj/d/repo/git/merge/7/?tab=diff#note')?.number).toBe(7)
  })

  it.each([
    'not a url',
    'ftp://host.example/p/proj/d/repo/git/merge/7',
    'https://host.example/p/proj/d/repo/git/merge/0',
    'https://host.example/p/proj/d/repo/git/merge/abc',
    'https://host.example/p/proj/d/repo/pull/7',
    'https://host.example/p/proj/git/merge/7',
  ])('rejects %s', (value) => {
    expect(parseCodingMergeUrl(value)).toBeUndefined()
  })
})
