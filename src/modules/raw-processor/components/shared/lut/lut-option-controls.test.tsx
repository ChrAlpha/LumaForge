import { TIER1_LUT_COLOR_PROFILES } from '@lumaforge/luma-color-runtime'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { deriveLUTPicker } from '../../../services/look/lut-picker-model'
import { LUTOutputOptionButton } from './LUTOutputOptionButton'
import { LUTProfileButton } from './LUTProfileButton'

const [profile] = TIER1_LUT_COLOR_PROFILES

describe('lUTProfileButton', () => {
  it('names the contract, reports selection, and selects its profile', () => {
    const onSelect = vi.fn()
    const name = `Use ${profile.label} as LUT input`
    const [option] = deriveLUTPicker({ draft: {} }, [profile]).inputs.suggested
    const { rerender } = render(
      <LUTProfileButton option={option} onSelect={onSelect} />,
    )

    const button = screen.getByRole('button', { name })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('data-raw-lut', 'contract-option')
    expect(button).toHaveAttribute('data-raw-lut-size', 'comfortable')

    fireEvent.click(button)
    expect(onSelect).toHaveBeenCalledWith(profile)

    rerender(
      <LUTProfileButton
        option={{ ...option, selected: true }}
        onSelect={onSelect}
        size="touch"
        surface="on-photo"
      />,
    )
    const active = screen.getByRole('button', { name })
    expect(active).toHaveAttribute('aria-pressed', 'true')
    expect(active).toHaveAttribute('data-raw-lut-size', 'touch')
    expect(active).toHaveTextContent(profile.label)
  })
})

describe('lUTOutputOptionButton', () => {
  it('names the output, reports selection, and selects its option', () => {
    const [option] = deriveLUTPicker({ draft: {} }, [profile]).outputs.suggested
    const onSelect = vi.fn()
    const { rerender } = render(
      <LUTOutputOptionButton option={option} onSelect={onSelect} />,
    )

    const button = screen.getByRole('button', {
      name: `Use ${option.label} as LUT output`,
    })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toBeEnabled()
    expect(button).toHaveTextContent(option.label)

    fireEvent.click(button)
    expect(onSelect).toHaveBeenCalledWith(option.value)

    rerender(
      <LUTOutputOptionButton
        option={{ ...option, selected: true }}
        onSelect={onSelect}
        size="touch"
        surface="on-photo"
      />,
    )
    expect(
      screen.getByRole('button', { name: `Use ${option.label} as LUT output` }),
    ).toHaveAttribute('aria-pressed', 'true')
  })
})
