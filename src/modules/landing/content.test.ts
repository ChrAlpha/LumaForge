import { VERDICTS } from '@lumaforge/look-compiler/verdict'
import { describe, expect, it } from 'vitest'

import { SUPPORTED_RAW_EXTENSIONS } from '~/lib/raw/decoder'
import enMessages from '~/locales/en.json'
import zhMessages from '~/locales/zh-CN.json'
import {
  COMPILE_TARGET_COPY,
  MODEL_COPY,
  SHORTFALL_COPY,
} from '~/modules/raw-processor/services/look/compile-facts'

import {
  COMPILED_TARGETS,
  countMoreFormats,
  HEADLINE_FORMATS,
  LANDING_LOOK,
  PIPELINE_STEPS,
  REFERENCE_FRAME,
  REPRODUCTION_COPY,
} from './content'

describe('landing content truthfulness', () => {
  it('only headlines formats the decoder actually accepts', () => {
    for (const extension of HEADLINE_FORMATS) {
      expect(SUPPORTED_RAW_EXTENSIONS.has(extension)).toBe(true)
    }
    expect(new Set(HEADLINE_FORMATS).size).toBe(HEADLINE_FORMATS.length)
  })

  it('derives the "and more" count from the decoder support set', () => {
    expect(countMoreFormats()).toBe(
      SUPPORTED_RAW_EXTENSIONS.size - HEADLINE_FORMATS.length,
    )
    expect(countMoreFormats()).toBeGreaterThan(0)
  })

  it('names every headline format in both locales and interpolates the count', () => {
    for (const messages of [enMessages, zhMessages]) {
      const sentence = messages['landing.formats']
      expect(sentence).toContain('{{more}}')
      for (const extension of HEADLINE_FORMATS) {
        expect(sentence).toContain(`.${extension.toUpperCase()}`)
      }
    }
  })

  it('runs the rail from RAW development through the look to one output', () => {
    const roles = PIPELINE_STEPS.map(([, role]) => role)
    expect(roles).toEqual([
      'stage',
      'stage',
      'stage',
      'look',
      'look',
      'look',
      'output',
    ])
  })
})

describe('landing renders', () => {
  it('holds the derived facts to the types the page reads', () => {
    expect(LANDING_LOOK.lookSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(LANDING_LOOK.source.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(LANDING_LOOK.controlPoints.length).toBeGreaterThan(0)
    expect(REFERENCE_FRAME.width).toBeGreaterThan(0)
    expect(REFERENCE_FRAME.height).toBeGreaterThan(0)

    expect(COMPILED_TARGETS.map(({ id }) => id)).toEqual(
      Object.keys(COMPILE_TARGET_COPY),
    )
    for (const target of COMPILED_TARGETS) {
      expect(VERDICTS).toContain(target.verdict)
      expect(Object.keys(MODEL_COPY)).toContain(target.model)
      expect(Object.keys(REPRODUCTION_COPY)).toContain(target.reproduction)
      for (const { gate } of target.shortfalls)
        expect(Object.keys(SHORTFALL_COPY)).toContain(gate)
    }
  })
})
