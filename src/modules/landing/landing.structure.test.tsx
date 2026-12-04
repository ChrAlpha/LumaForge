import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '~/lib/i18n'
import { Component } from '~/pages/(main)/index.sync'

import {
  COMPILED_TARGETS,
  countMoreFormats,
  LANDING_LOOK,
  REFERENCE_FRAME,
  REFERENCE_RENDERS,
} from './content'

const ROOT = resolve(__dirname, '..', '..', '..')

function renderLanding() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <Component />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function expectLocalWebp(relativePath: string) {
  const header = readFileSync(resolve(ROOT, 'public', relativePath)).subarray(
    0,
    12,
  )
  expect(header.toString('ascii', 0, 4)).toBe('RIFF')
  expect(header.toString('ascii', 8, 12)).toBe('WEBP')
}

function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('no-preference') ? !reduced : reduced,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  )
}

describe('landing semantic structure', () => {
  beforeEach(() => {
    localStorage.setItem('lumaforge.locale', 'en')
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('compares the reference frame rendered without and with the landing look', () => {
    renderLanding()

    const slider = screen.getByRole('slider', {
      name: `Compare the reference scene without and with ${LANDING_LOOK.title}`,
    })
    const figure = slider.closest('figure')
    expect(figure).not.toBeNull()
    const images = [...figure!.querySelectorAll('img')]
    expect(images.map((image) => image.getAttribute('src'))).toEqual([
      REFERENCE_RENDERS.without,
      REFERENCE_RENDERS.with,
    ])
    for (const image of images) {
      expect(image).toHaveAttribute('width', String(REFERENCE_FRAME.width))
      expect(image).toHaveAttribute('height', String(REFERENCE_FRAME.height))
    }
    expect(
      figure!.querySelector('.lf-compare-tag.lf-tag-left'),
    ).toHaveTextContent('Without the look')
    expect(
      figure!.querySelector('.lf-compare-tag.lf-tag-right'),
    ).toHaveTextContent(LANDING_LOOK.title)

    const caption = figure!.querySelector('figcaption')
    expect(caption).toHaveTextContent(
      `Reference scene · ${REFERENCE_FRAME.device} · CC0 · raw.pixls.us`,
    )
    expect(caption).toHaveTextContent(
      `${REFERENCE_FRAME.width} × ${REFERENCE_FRAME.height}, rendered at full strength`,
    )
  })

  it('names the four verbs in order, each with its artifact', () => {
    renderLanding()

    const section = screen
      .getByRole('heading', { level: 2, name: 'Four verbs, one engine.' })
      .closest('section')
    const list = section!.querySelector('ol.lf-verb-list')
    expect(list).not.toBeNull()
    const verbs = [...list!.children] as HTMLElement[]
    expect(verbs.map((verb) => verb.dataset.verb)).toEqual([
      'ingest',
      'apply',
      'compile',
      'verify',
    ])
    verbs.forEach((verb, index) => {
      expect(verb.querySelector('.lf-step-index')).toHaveTextContent(
        String(index + 1).padStart(2, '0'),
      )
    })
    expect(
      within(section as HTMLElement)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Ingest', 'Apply', 'Compile', 'Verify'])
  })

  it('shows the landing look as the library keeps it, with its recipe to take', () => {
    const { container } = renderLanding()

    const sheet = container.querySelector(
      '[data-verb="ingest"] .lf-look-sheet',
    ) as HTMLElement
    expect(sheet).toHaveTextContent(LANDING_LOOK.title)
    expect(sheet).toHaveTextContent(
      `${LANDING_LOOK.source.filename}, a recipe of ${LANDING_LOOK.controlPoints.length} control points`,
    )
    expect(sheet).toHaveTextContent(`Input${LANDING_LOOK.input}`)
    expect(sheet).toHaveTextContent(`Output${LANDING_LOOK.output}`)
    expect(sheet).toHaveTextContent('RenditionsSDR')
    const identity = within(sheet).getByTitle(LANDING_LOOK.lookSha256)
    expect(identity).toHaveTextContent(LANDING_LOOK.lookSha256.slice(0, 12))

    const points = sheet.querySelector('.lf-recipe-points')
    expect(points).toHaveAttribute('aria-hidden', 'true')
    expect(points!.querySelectorAll('li')).toHaveLength(
      LANDING_LOOK.controlPoints.length,
    )
    expect(
      within(sheet).getByRole('link', { name: 'Download the recipe' }),
    ).toHaveAttribute('download', LANDING_LOOK.source.filename)
  })

  it('shows the lab that applies a look, with the formats it opens', () => {
    const { container } = renderLanding()

    const apply = container.querySelector('[data-verb="apply"]') as HTMLElement
    // The phone crop shows the processed half and the look card only, and a
    // preview is not an exported JPEG.
    const image = within(apply).getByRole('img', {
      name: `The LumaForge RAW lab in Chromium with a DNG open and ${LANDING_LOOK.title} applied: the preview of the photo with the look, and the look card with its recipe.`,
    })
    expect(image).toHaveAttribute('src', '/landing-lab.webp')
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('width', '1440')
    expect(image).toHaveAttribute('height', '900')
    const source = image.closest('picture')!.querySelector('source')
    expect(source).toHaveAttribute('srcset', '/landing-lab-mobile.webp')
    expect(source).toHaveAttribute('media', '(max-width: 640px)')
    expectLocalWebp('landing-lab.webp')
    expectLocalWebp('landing-lab-mobile.webp')

    const formats = within(apply).getByText(
      new RegExp(`and ${countMoreFormats()} more RAW formats`),
    )
    expect(formats).toHaveTextContent('.ARW')
    expect(formats).toHaveTextContent('No account, no install, no upload.')
  })

  it('renders the apply graph as an ordered seven-step rail', () => {
    renderLanding()

    const rail = screen.getByRole('list', {
      name: 'Color pipeline from RAW development to JPEG',
    })
    expect(rail.tagName).toBe('OL')

    const expectedSteps = [
      ['RAW technical development', 'stage'],
      ['Scene-linear color', 'stage'],
      ['Your tone and color edits', 'stage'],
      ["The look's declared input", 'look'],
      ['The look', 'look'],
      ["The look's declared output", 'look'],
      ['Full-resolution JPEG', 'output'],
    ]
    const items = within(rail).getAllByRole('listitem')

    expect(items).toHaveLength(expectedSteps.length)
    items.forEach((item, index) => {
      const [label, role] = expectedSteps[index]
      expect(item).toHaveTextContent(String(index + 1).padStart(2, '0'))
      expect(item).toHaveTextContent(label)
      expect(item).toHaveAttribute('data-contract-role', role)
    })
  })

  it('states each compile verdict, its statistics and what held it back', () => {
    const { container } = renderLanding()

    const rows = [
      ...container.querySelectorAll(
        '[data-verb="compile"] .lf-target-list > li',
      ),
    ] as HTMLElement[]
    expect(rows).toHaveLength(COMPILED_TARGETS.length)
    const labels = {
      'panasonic-lumix-cube': 'LUMIX (.CUBE)',
      'adobe-rgbtable-xmp': 'Camera Raw (.xmp)',
    }
    const verdicts = {
      exact: 'Exact',
      close: 'Close',
      approximate: 'Approximate',
      refused: 'Refused',
    }
    COMPILED_TARGETS.forEach((target, index) => {
      const row = rows[index]
      expect(row).toHaveAttribute('data-compile-verdict', target.verdict)
      expect(row).toHaveTextContent(labels[target.id])
      expect(row).toHaveTextContent(target.filename)
      expect(row).toHaveTextContent(verdicts[target.verdict])
      expect(row).toHaveTextContent(
        `ΔE00 p50 ${target.p50.toFixed(2)} · p95 ${target.p95.toFixed(2)}`,
      )
      expect(row.querySelectorAll('.lf-target-note')).toHaveLength(
        target.shortfalls.length,
      )
      for (const { value, limit } of target.shortfalls)
        expect(row).toHaveTextContent(
          `${value.toFixed(2)}, over the ${limit.toFixed(2)} the next verdict allows`,
        )
    })
    expect(
      COMPILED_TARGETS.find(({ verdict }) => verdict === 'approximate')
        ?.shortfalls.length,
    ).toBeGreaterThan(0)
  })

  it('states that each file reproduces its report, and parity with lmfg', () => {
    const { container } = renderLanding()

    const verify = container.querySelector(
      '[data-verb="verify"]',
    ) as HTMLElement
    const rows = [
      ...verify.querySelectorAll('.lf-target-list > li'),
    ] as HTMLElement[]
    expect(rows).toHaveLength(COMPILED_TARGETS.length)
    COMPILED_TARGETS.forEach((target, index) => {
      expect(rows[index]).toHaveTextContent(target.filename)
      expect(rows[index]).toHaveTextContent('Reproduces its compile report')
    })
    expect(verify).toHaveTextContent(
      'a file compiled in Chromium has the bytes lmfg compiles',
    )
  })

  it('states three guarantees as a ledger', () => {
    renderLanding()

    const ledger = screen.getByRole('region', {
      name: 'LumaForge processing guarantees',
    })
    const terms = [...ledger.querySelectorAll('dt')]
    const definitions = [...ledger.querySelectorAll('dd')]

    expect(ledger.querySelectorAll('dl > div')).toHaveLength(3)
    expect(terms.map((term) => term.textContent)).toEqual([
      'Local by default',
      'Fail closed',
      'Preview is not export',
    ])
    expect(definitions[0]).toHaveTextContent('stay on this device')
    expect(definitions[1]).toHaveTextContent('export stops')
    expect(definitions[2]).toHaveTextContent('full-resolution export')
    expect(within(ledger).queryByRole('heading')).toBeNull()
  })

  it('provides a skip link to the main content', () => {
    renderLanding()

    expect(
      screen.getByRole('link', { name: 'Skip to main content' }),
    ).toHaveAttribute('href', '#landing-main')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'landing-main')
  })

  it('exposes truthful compare bounds and reaches them from the keyboard', async () => {
    const user = userEvent.setup()
    renderLanding()

    const slider = screen.getByRole('slider', {
      name: `Compare the reference scene without and with ${LANDING_LOOK.title}`,
    })
    expect(slider).toHaveAttribute('aria-valuemin', '2')
    expect(slider).toHaveAttribute('aria-valuemax', '98')
    expect(slider).toHaveAttribute('aria-valuenow', '50')
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      `50% Without the look, 50% ${LANDING_LOOK.title}`,
    )

    const handle = slider.querySelector('.lf-compare-handle')
    expect(handle).toHaveTextContent('')
    expect(
      handle!.querySelector('svg.lucide-chevrons-left-right'),
    ).toHaveAttribute('width', '19')

    slider.focus()
    await user.keyboard('{Home}')
    expect(slider).toHaveAttribute('aria-valuenow', '2')
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      `2% Without the look, 98% ${LANDING_LOOK.title}`,
    )
    // Right and Up step towards the end, 2% at a time, and Home is a floor.
    await user.keyboard('{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '2')
    await user.keyboard('{ArrowRight}')
    expect(slider).toHaveAttribute('aria-valuenow', '4')
    await user.keyboard('{ArrowUp}')
    expect(slider).toHaveAttribute('aria-valuenow', '6')

    await user.keyboard('{End}')
    expect(slider).toHaveAttribute('aria-valuenow', '98')
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      `98% Without the look, 2% ${LANDING_LOOK.title}`,
    )
    // Left and Down step back, and End is a ceiling.
    await user.keyboard('{ArrowRight}')
    expect(slider).toHaveAttribute('aria-valuenow', '98')
    await user.keyboard('{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '96')
    await user.keyboard('{ArrowDown}')
    expect(slider).toHaveAttribute('aria-valuenow', '94')
  })

  it('rests at the centre when the visitor prefers reduced motion', () => {
    stubReducedMotion(true)
    renderLanding()

    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '50')
  })

  it('arms the reveal sweep only when motion is allowed and yields to input', async () => {
    stubReducedMotion(false)
    const user = userEvent.setup()
    renderLanding()

    const slider = screen.getByRole('slider')
    expect(slider).toHaveAttribute('aria-valuenow', '86')

    slider.focus()
    await user.keyboard('{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '84')
  })
})

describe('landing asset and CSS contract', () => {
  it('ships local module CSS without remote or synthetic surfaces', () => {
    const cssPaths = [
      resolve(__dirname, 'landing.css'),
      resolve(__dirname, 'landing.sections.css'),
    ]
    const css = cssPaths.map((path) => readFileSync(path, 'utf8')).join('\n')

    expect(css).not.toMatch(/images\.unsplash\.com/)
    expect(css).not.toMatch(/https?:\/\//)
    expect(css).not.toMatch(/backdrop-filter/)
    expect(css).not.toMatch(/background-clip:\s*text/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).not.toMatch(/oklch\(\s*[01](?:\.0+)?\s+0\s+0/)
  })
})
