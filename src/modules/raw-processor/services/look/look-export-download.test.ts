import { describe, expect, it, vi } from 'vitest'

import { testCompiledArtifact } from '../../test-support/builders'
import {
  downloadCompiledArtifact,
  downloadLookExport,
} from './look-export-download'

function environment() {
  const links: Array<{ href: string; download: string }> = []
  const blobs = new Map<string, Blob>()
  let next = 0
  return {
    links,
    blobs,
    env: {
      document: {
        body: { append: vi.fn() },
        createElement: () => {
          const link = {
            href: '',
            download: '',
            click: () =>
              links.push({ href: link.href, download: link.download }),
            remove: vi.fn(),
          }
          return link
        },
      } as unknown as Pick<Document, 'createElement' | 'body'>,
      URL: {
        createObjectURL: (blob: Blob) => {
          const url = `blob:${next++}`
          blobs.set(url, blob)
          return url
        },
        revokeObjectURL: vi.fn(),
      },
    },
  }
}

describe('a look export', () => {
  it('saves the untouched source and the contract file beside it', async () => {
    const { links, blobs, env } = environment()
    const bytes = new TextEncoder().encode('TITLE "Warm"')
    downloadLookExport(
      {
        source: { filename: 'warm.cube', bytes },
        format: 'cube',
        contract: { schema: 'lmfg.contract.v1' } as never,
      },
      env,
    )
    expect(links.map((link) => link.download)).toEqual([
      'warm.cube',
      'warm.cube.contract.json',
    ])
    expect(await blobs.get(links[0].href)!.text()).toBe('TITLE "Warm"')
    expect(JSON.parse(await blobs.get(links[1].href)!.text())).toEqual({
      schema: 'lmfg.contract.v1',
    })
  })

  it('saves the source alone when this build cannot restate the contract', () => {
    const { links, env } = environment()
    downloadLookExport(
      {
        source: { filename: 'future.cube', bytes: new Uint8Array(1) },
        format: 'cube',
        contract: null,
      },
      env,
    )
    expect(links.map((link) => link.download)).toEqual(['future.cube'])
  })
})

describe('a compiled artifact', () => {
  it('saves its bytes under its delivered name, as bytes', async () => {
    const { links, blobs, env } = environment()
    downloadCompiledArtifact(
      testCompiledArtifact({
        bytes: new TextEncoder().encode('TITLE "Warm"'),
        filename: 'WARM.CUBE',
      }),
      env,
    )
    expect(links.map((link) => link.download)).toEqual(['WARM.CUBE'])
    const blob = blobs.get(links[0].href)!
    expect(blob.type).toBe('application/octet-stream')
    expect(await blob.text()).toBe('TITLE "Warm"')
  })
})
