import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { I18nProvider } from '~/lib/i18n'
import { Component } from '~/pages/(main)/index.sync'

import { countMoreFormats } from './content'

function renderLanding() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <Component />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function expectRawLabLinks(name: string, count: number) {
  const links = screen.getAllByRole('link', { name })
  expect(links).toHaveLength(count)
  for (const link of links) {
    expect(link).toHaveAttribute('href', '/raw')
  }
}

describe('landing page i18n', () => {
  beforeEach(() => {
    localStorage.setItem('lumaforge.locale', 'zh-CN')
  })

  afterEach(() => {
    localStorage.clear()
    document.documentElement.lang = 'en'
  })

  it('renders representative Chinese hero and verb copy', () => {
    renderLanding()

    expect(document.documentElement).toHaveAttribute('lang', 'zh-CN')

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: '看清风格，量准每一份副本。',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'LumaForge 从 RAW 的场景线性色彩出发渲染风格，赋予它身份，再把它编译给 LUMIX 相机或 Camera Raw，并用 ΔE00 量出差异。这一切都在你的浏览器里完成。',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        new RegExp(
          `及另外 ${countMoreFormats()} 种 RAW 格式。无需账号、无需安装、不上传。`,
        ),
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: '四个动作，同一个引擎。' }),
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['导入', '应用', '编译', '校验'])
    // The look page's words for the same facts.
    expect(screen.getByText('未套用风格')).toBeInTheDocument()
    expect(screen.getAllByText('近似').length).toBeGreaterThan(0)
    expect(screen.getAllByText('复现了编译报告')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'GPL-3.0 开源' })).toHaveAttribute(
      'target',
      '_blank',
    )

    expectRawLabLinks('进入 RAW Lab', 2)
    expectRawLabLinks('打开 RAW Lab', 1)
  })

  it('switches to representative English hero and verb copy', async () => {
    const user = userEvent.setup()
    renderLanding()

    await user.click(screen.getByRole('button', { name: 'Switch to English' }))

    expect(document.documentElement).toHaveAttribute('lang', 'en')

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'See the look. Measure every copy.',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'LumaForge renders a look on your RAW from scene-linear color, gives it an identity, and compiles it for a LUMIX camera or Camera Raw with the difference measured in ΔE00. It all runs in your browser.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        new RegExp(
          `and ${countMoreFormats()} more RAW formats\\. No account, no install, no upload\\.`,
        ),
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Four verbs, one engine.',
      }),
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Ingest', 'Apply', 'Compile', 'Verify'])
    expect(
      screen.getByRole('link', { name: 'Open source under GPL-3.0' }),
    ).toHaveAttribute('target', '_blank')

    expectRawLabLinks('Open RAW lab', 3)
  })
})
