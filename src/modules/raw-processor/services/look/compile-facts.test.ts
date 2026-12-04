import type {
  AdobeRgbTable,
  LookFidelityReport,
} from '@lumaforge/look-compiler'
import { COMPILE_TARGETS, compileTargetById } from '@lumaforge/look-compiler'
import type { Look } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { testFidelityReport } from '../../test-support/builders'
import {
  CAMERA_RAW_GRIDS,
  compileReportFacts,
  compileTargetOptions,
  PAGE_COMPILE_TARGETS,
} from './compile-facts'
import type { CompileOrder } from './compile-look'

// The page offers what the compiler declares; its main thread cannot read
// the registry, so these hold the page's copy to it.
describe('the compile choices a page offers', () => {
  it('names registered targets', () => {
    expect(PAGE_COMPILE_TARGETS).toEqual(
      COMPILE_TARGETS.map((target) => target.id),
    )
  })

  it('offers the Camera Raw grids its target declares, its default first', () => {
    const { options } = compileTargetById('adobe-rgbtable-xmp')!
    expect('grid' in options).toBe(true)
    expect('grid' in options && CAMERA_RAW_GRIDS).toEqual(
      'grid' in options && options.grid.values,
    )
    expect(compileTargetOptions('adobe-rgbtable-xmp', 64)).toEqual({
      grid: 64,
    })
    expect(compileTargetOptions('panasonic-lumix-cube', 64)).toEqual({})
    expect(
      Object.keys(compileTargetById('panasonic-lumix-cube')!.options),
    ).toEqual([])
  })
})

describe('what a report says about its file', () => {
  const order: CompileOrder = {
    lookSha256: 'a'.repeat(64),
    intensity: 1,
    targetId: 'adobe-rgbtable-xmp',
    options: { grid: 64 },
  }
  const report = (
    verdict: LookFidelityReport['verdict'],
    grid: number,
    labels: readonly string[],
  ) => testFidelityReport({ verdict, options: { grid }, labels })

  it('names the grid a look kept over the one asked, and no measurement label', () => {
    expect(
      compileReportFacts(
        report('exact', 33, ['ideal-capture', 'model-unverified']),
        order,
      ).notes,
    ).toEqual([{ key: 'raw.look.compile.note.ownGrid', values: { size: 33 } }])
    expect(
      compileReportFacts(report('close', 64, ['ideal-capture']), order).notes,
    ).toEqual([])
  })

  it('says each label the Camera Raw target puts on a file, by the name the target gives it', () => {
    // A 64³ ProPhoto table under a scene look carries both file labels.
    const labels = compileTargetById('adobe-rgbtable-xmp')!.labels(
      {
        dimensions: 3,
        divisions: 64,
        primaries: 'prophoto',
        gamma: 'gamma18',
      } as AdobeRgbTable,
      { contract: { role: 'scene-creative' } } as Look,
    )
    expect(
      compileReportFacts(report('close', 64, labels), order).notes,
    ).toEqual([
      { key: 'raw.look.compile.note.cameraRaw187' },
      { key: 'raw.look.compile.note.amount' },
    ])
  })

  it('says nothing about a file a refused report never makes', () => {
    expect(
      compileReportFacts(
        report('refused', 17, ['requires-camera-raw-18.7']),
        order,
      ).notes,
    ).toEqual([])
  })

  it('names what kept an approximate or refused file from the next verdict, a class the overall figures pass included', () => {
    // Overall p95 1.79 passes Close, but skin tones miss Approximate's 5.
    const refused = testFidelityReport({
      verdict: 'refused',
      p50: 0.4,
      p95: 1.79,
    })
    const skin = refused.pipeline!.classes.skin
    const measured = {
      ...refused,
      pipeline: {
        ...refused.pipeline!,
        classes: {
          ...refused.pipeline!.classes,
          skin: { ...skin, p95: 5.4, p99: 5.4, max: 5.4 },
        },
      },
    } as LookFidelityReport
    expect(compileReportFacts(measured, order).notes).toEqual([
      {
        key: 'raw.look.compile.shortfall.skinP95',
        values: { value: '5.40', limit: '5.00' },
      },
    ])
    // Approximate: the gates Close asks for.
    expect(
      compileReportFacts(
        testFidelityReport({ verdict: 'approximate', p50: 0.6, p95: 2.4 }),
        order,
      ).notes,
    ).toEqual([
      {
        key: 'raw.look.compile.shortfall.overallP95',
        values: { value: '2.40', limit: '2.00' },
      },
      {
        key: 'raw.look.compile.shortfall.grayP95',
        values: { value: '2.40', limit: '1.50' },
      },
      {
        key: 'raw.look.compile.shortfall.skinP95',
        values: { value: '2.40', limit: '2.00' },
      },
    ])
  })
})
