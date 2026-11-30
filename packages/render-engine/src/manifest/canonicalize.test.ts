/// <reference types="node" />
// @vitest-environment node
import { createHash } from 'node:crypto'

import {
  NEUTRAL_SELECTIVE_COLOR,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it, vi } from 'vitest'

import {
  canonicalizeJson,
  computeManifestSha256,
  sealRenderManifest,
  verifyManifestSha256,
} from './canonicalize'
import { colorGraphIdentity } from './color-graph-descriptor'
import { tableLook } from './look.fixture'
import { fingerprintLook, lookIdentity } from './look-identity'
import { parseRenderManifest } from './parse-render-manifest'
import type { RenderManifest } from './render-manifest'
import { projectManifestRenderParams } from './render-params'

function nodeSha256OfText(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

describe('canonicalizeJson', () => {
  it('orders object keys lexicographically at every level', () => {
    const a = canonicalizeJson({ b: 2, a: 1, nested: { y: 1, x: 2 } })
    const b = canonicalizeJson({ a: 1, b: 2, nested: { x: 2, y: 1 } })
    expect(a).toBe(b)
    expect(a).toBe('{"a":1,"b":2,"nested":{"x":2,"y":1}}')
  })

  it('preserves array order', () => {
    expect(canonicalizeJson([3, 1, 2])).toBe('[3,1,2]')
  })

  it('drops undefined-valued object fields entirely', () => {
    expect(canonicalizeJson({ a: 1, b: undefined, c: 3 })).toBe('{"a":1,"c":3}')
  })

  it('preserves explicit null', () => {
    expect(canonicalizeJson({ a: null })).toBe('{"a":null}')
  })

  it('escapes strings per JSON.stringify defaults', () => {
    expect(canonicalizeJson({ s: 'a "b" \n c' })).toBe(
      '{"s":"a \\"b\\" \\n c"}',
    )
  })

  it('writes finite numbers as canonical decimals', () => {
    expect(canonicalizeJson({ n: 1, m: 1.5, neg: -0.25 })).toBe(
      '{"m":1.5,"n":1,"neg":-0.25}',
    )
  })

  it('throws on non-finite numbers', () => {
    expect(() => canonicalizeJson({ n: Number.NaN })).toThrow(/non-finite/)
    expect(() => canonicalizeJson({ n: Number.POSITIVE_INFINITY })).toThrow(
      /non-finite/,
    )
  })

  it('throws on BigInt', () => {
    expect(() => canonicalizeJson({ n: 1n })).toThrow(/BigInt/)
  })

  it('top-level undefined throws', () => {
    expect(() => canonicalizeJson(undefined)).toThrow(/undefined/)
  })

  it('produces the same hash as node:crypto for the canonical string', () => {
    const canonical = canonicalizeJson({ a: 1, b: { c: 2 } })
    expect(computeManifestSha256({ a: 1, b: { c: 2 } })).toBe(
      nodeSha256OfText(canonical),
    )
  })
})

describe('computeManifestSha256', () => {
  it('strips the manifest_sha256 field before hashing', () => {
    const without = { a: 1, b: 2 }
    const withHash = { a: 1, b: 2, manifest_sha256: 'should-be-stripped' }
    expect(computeManifestSha256(withHash)).toBe(computeManifestSha256(without))
  })

  it('changes when any other field changes', () => {
    expect(computeManifestSha256({ a: 1 })).not.toBe(
      computeManifestSha256({ a: 2 }),
    )
  })

  it('hashes the canonical text of the object without manifest_sha256', () => {
    expect(
      computeManifestSha256({ b: { d: 2, c: 1 }, a: 1, manifest_sha256: 'x' }),
    ).toBe(nodeSha256OfText('{"a":1,"b":{"c":1,"d":2}}'))
  })

  it('keeps literal SHA-256 vectors of canonical text', () => {
    expect(computeManifestSha256({ manifest_sha256: 'x' })).toBe(
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    )
    expect(
      computeManifestSha256({ b: { d: 2, c: 1 }, a: 1, manifest_sha256: 'x' }),
    ).toBe('e76ac5ae6490996b6dca973d72bbd741c6f70ce416729c49c3c0b61241ec5644')
  })

  it('hashes an own top-level __proto__ field like any other field', () => {
    const parsed = JSON.parse(
      '{"a":1,"__proto__":{"evil":1},"manifest_sha256":"x"}',
    ) as object
    expect(computeManifestSha256(parsed)).toBe(
      nodeSha256OfText('{"__proto__":{"evil":1},"a":1}'),
    )
    expect(computeManifestSha256(parsed)).not.toBe(
      computeManifestSha256({ a: 1 }),
    )
  })

  it('is stable under different field insertion orders', () => {
    const a = { b: 2, a: 1, c: { y: 1, x: 2 } }
    const b = { a: 1, c: { x: 2, y: 1 }, b: 2 }
    expect(computeManifestSha256(a)).toBe(computeManifestSha256(b))
  })
})

describe('sealRenderManifest / verifyManifestSha256 roundtrip', () => {
  const rawRenderExposure = { ev: -0.5, source: 'dng-baseline' as const }
  // A quick preview through a display-look LUT, as the current writers
  // record it: no calibration, a versioned descriptor, complete params.
  function buildExampleManifest(
    userExposureEv = 0.3,
  ): Omit<RenderManifest, 'manifest_sha256'> {
    const userColor = { userExposureEv, userTemperature: 12, userTint: -2 }
    const look = tableLook()
    const graph = resolveExportColorGraph({
      intensity: 0.8,
      look,
      ...userColor,
      selectiveColor: NEUTRAL_SELECTIVE_COLOR,
      rawRenderExposure: {
        ...rawRenderExposure,
        multiplier: 2 ** rawRenderExposure.ev,
      },
    })
    if (!graph.supported) throw new Error(graph.message)
    return {
      manifest_version: 2,
      kind: 'preview',
      produced_at: '2026-06-13T12:00:00Z',
      parent_manifest_sha256: null,

      source_raw: {
        sha256:
          '9f3a2c0000000000000000000000000000000000000000000000000000000000',
        byte_size: 31_457_280,
        filename: 'DSC0042.ARW',
        decoded_dimensions: { width: 6000, height: 4000 },
      },

      calibration: null,

      look: {
        look_sha256: fingerprintLook(lookIdentity(look)),
        source: {
          kind: 'catalog',
          catalog_url: 'https://profiles.example/catalog.json',
          entry_url: 'https://profiles.example/display/manifest.json',
          entry_id: 'display/identity',
          entry_version: '1.2.0',
          asset_sha256:
            'a1b2c30000000000000000000000000000000000000000000000000000000000',
          license: 'CC0-1.0',
        },
      },

      color_graph: colorGraphIdentity(graph),

      render_params: projectManifestRenderParams({
        userColor,
        intensity: 0.8,
        rawRenderExposure,
      }),

      output: {
        format: 'jpeg',
        dimensions: { width: 1024, height: 683 },
        color_space: 'srgb',
        quality: 85,
        filename: 'preview-001.jpg',
        sha256:
          'ee11ee0000000000000000000000000000000000000000000000000000000000',
      },

      policy: {
        kind: 'preview-quick',
        row_slice: 32,
        concurrency: 1,
        max_pixels: 2_000_000,
      },

      environment: {
        render_engine: '0.1.0',
        luma_color_runtime: '0.1.0',
        luma_raw_runtime: '0.1.0',
        luma_jpeg_runtime: '0.1.0',
        native_artifacts: {
          build_id: 'raw-2026-06-10/jpeg-2026-06-10',
          variant: 'desktop',
        },
      },
    }
  }

  it('seals + verifies a complete RenderManifest example', () => {
    const sealed = sealRenderManifest(buildExampleManifest())
    expect(sealed.manifest_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyManifestSha256(sealed)).toBe(true)
    expect(parseRenderManifest(sealed).ok).toBe(true)
  })

  it('keeps the graph fingerprint and manifest seal across legal host number spellings', () => {
    const exposure = 1.0000000000000002
    const alternate = '1.0000000000000003'
    expect(Number(alternate)).toBe(exposure)
    const reference = sealRenderManifest(buildExampleManifest(exposure))
    const stringify = JSON.stringify
    const host = vi
      .spyOn(JSON, 'stringify')
      .mockImplementation((...args: Parameters<typeof stringify>) =>
        args[0] === exposure ? alternate : stringify(...args),
      )
    try {
      expect(JSON.stringify(exposure)).toBe(alternate)
      const rebuilt = sealRenderManifest(buildExampleManifest(exposure))
      expect(rebuilt.color_graph.fingerprint).toBe(
        reference.color_graph.fingerprint,
      )
      expect(rebuilt.manifest_sha256).toBe(reference.manifest_sha256)
      expect(verifyManifestSha256(reference)).toBe(true)
    } finally {
      host.mockRestore()
    }
  })

  it('keeps the canonical params bytes and the hash of the example', () => {
    const sealed = sealRenderManifest(buildExampleManifest())
    expect(canonicalizeJson(sealed.render_params)).toBe(
      '{"color_balance":{"temperature":12,"tint":-2},"exposure_ev":0.3,' +
        '"intensity":0.8,"raw_render_exposure_ev":-0.5,' +
        '"raw_render_exposure_source":"dng-baseline",' +
        '"saturation":{"saturation":0,"vibrance":0},' +
        '"tone_curve":{"blacks":0,"contrast":0,"highlights":0,"shadows":0,"whites":0}}',
    )
    expect(sealed.manifest_sha256).toBe(
      'c505926ced4dd1aace1fc4e45059f2059ab135735a853565493d293d31d7683a',
    )
    expect(sealed.manifest_sha256).toBe(
      nodeSha256OfText(canonicalizeJson(buildExampleManifest())),
    )
  })

  it('survives a JSON roundtrip', () => {
    const sealed = sealRenderManifest(buildExampleManifest())
    const reparsed = JSON.parse(JSON.stringify(sealed))
    expect(verifyManifestSha256(reparsed)).toBe(true)
  })

  it('preserves unknown fields in the hash (forward compatibility)', () => {
    // Readers must hash the FULL parsed object including
    // fields they don't recognize. A writer that adds a new field gets a
    // different hash; that hash still verifies for a reader that ignores
    // the new field, as long as the reader hashes what's on disk.
    const original = sealRenderManifest(buildExampleManifest())
    const withExtra = {
      ...original,
      future_unknown_field: 'extra',
      manifest_sha256: '',
    }
    delete (withExtra as { manifest_sha256?: string }).manifest_sha256
    const extended = sealRenderManifest(
      withExtra as Omit<RenderManifest, 'manifest_sha256'>,
    )

    // The two hashes differ — the unknown field is part of the canonical
    // form, so it authenticates.
    expect(extended.manifest_sha256).not.toBe(original.manifest_sha256)
    // And the extended manifest still verifies (because the verifier
    // hashes whatever is on disk).
    expect(verifyManifestSha256(extended)).toBe(true)
  })

  it('detects tampering of any field', () => {
    const sealed = sealRenderManifest(buildExampleManifest())
    const tampered = {
      ...sealed,
      render_params: { ...sealed.render_params, exposure_ev: 99.9 },
    }
    expect(verifyManifestSha256(tampered)).toBe(false)
  })

  it('detects tampering of an unknown field (the forward-compat guarantee)', () => {
    const withExtra = {
      ...sealRenderManifest(buildExampleManifest()),
      future_unknown_field: 'original',
    } as Record<string, unknown>
    delete withExtra.manifest_sha256
    const extended = sealRenderManifest(
      withExtra as Omit<RenderManifest, 'manifest_sha256'>,
    )
    const tampered = { ...extended, future_unknown_field: 'mutated' }
    expect(verifyManifestSha256(tampered)).toBe(false)
  })

  it('rejects a manifest with no manifest_sha256 field', () => {
    const unsealed = buildExampleManifest() as object
    expect(verifyManifestSha256(unsealed)).toBe(false)
  })

  it('rejects a manifest_sha256 of the wrong shape', () => {
    expect(verifyManifestSha256({ manifest_sha256: 123 })).toBe(false)
    expect(verifyManifestSha256(null)).toBe(false)
    expect(verifyManifestSha256('not-an-object')).toBe(false)
  })
})
