// @vitest-environment node
import { readFile } from 'node:fs/promises'

import { decodeReferenceFrame } from '@lumaforge/render-engine/preview'
import { describe, expect, it } from 'vitest'

import lock from '../../../../packages/luma-raw-runtime/fixtures/public.lock.json'

// The committed frame against the fixture lock, without the fixture: the
// decode itself is checked by `pnpm reference-frame:check` where the RAW is.
describe('the bundled reference frame', () => {
  it('decodes, and names the locked reference fixture it was derived from', async () => {
    const bytes = new Uint8Array(
      await readFile(new URL('./reference-frame.bin', import.meta.url)),
    )
    const decoded = await decodeReferenceFrame(bytes)
    if (decoded.kind !== 'frame') throw new Error(decoded.message)
    const { header, data } = decoded.frame

    const [fixture] = lock.fixtures.filter(
      ({ purpose }) => purpose === 'reference-frame',
    )
    expect(header.source).toEqual({
      fixture: fixture.name,
      filename: fixture.file,
      sha256: fixture.sha256,
      license: fixture.license,
      url: fixture.url,
      device: `${fixture.deviceBrand} ${fixture.deviceModel}`,
    })
    expect(header.decode).toEqual({
      stage: 'quick',
      max_output_pixels: 600_000,
    })
    expect(header.width * header.height).toBeLessThanOrEqual(600_000)
    expect(data).toHaveLength(header.width * header.height * 3)
    expect(header.raw_render_exposure.source).toBe('dng-baseline')
    // The stage's caption names the frame CC0.
    expect(header.source.license).toMatch(/^CC0\b/)
  })
})
