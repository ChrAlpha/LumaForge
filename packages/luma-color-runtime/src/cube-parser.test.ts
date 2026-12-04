import { describe, expect, it } from 'vitest'

import { parseCubeLUT } from './cube-parser'
import { createTableLook, validateLUT } from './look'

const V_LOG_TO_REC709_METADATA = [
  'LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
  'LUMAFORGE_ROLE=combined-look-output',
  'LUMAFORGE_OUTPUT_GAMUT=srgb-rec709',
  'LUMAFORGE_OUTPUT_TRANSFER=bt709',
  'LUMAFORGE_OUTPUT_RANGE=full',
]

/** Identity rows in .cube order: red varies fastest, blue slowest. */
function identityRows(size: number): string[] {
  const rows: string[] = []
  const step = 1 / (size - 1)
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        rows.push(
          [r * step, g * step, b * step].map((v) => v.toFixed(6)).join(' '),
        )
      }
    }
  }
  return rows
}

/** A .cube laid out the way grading tools export one: header, then rows. */
function cubeText({
  comments = [],
  domainMax,
  domainMin,
  rows,
  size = 17,
  title,
}: {
  comments?: string[]
  domainMax?: string
  domainMin?: string
  rows?: string[]
  size?: number | string
  title?: string
} = {}): string {
  const numericSize = typeof size === 'number' ? size : 17
  return [
    ...comments.map((comment) => `# ${comment}`),
    ...(title === undefined ? [] : [`TITLE "${title}"`]),
    ...(domainMin === undefined ? [] : [`DOMAIN_MIN ${domainMin}`]),
    ...(domainMax === undefined ? [] : [`DOMAIN_MAX ${domainMax}`]),
    `LUT_3D_SIZE ${size}`,
    '',
    ...(rows ?? identityRows(numericSize)),
  ].join('\n')
}

describe('parseCubeLUT size and data count', () => {
  it('reads a supported grid into validated RGB triples in cube order', () => {
    const lut = parseCubeLUT(cubeText())
    expect(lut.size).toBe(17)
    expect(lut.data).toBeInstanceOf(Float32Array)
    expect(lut.data.length).toBe(17 ** 3 * 3)
    expect(Array.from(lut.data.subarray(3, 6))).toEqual([1 / 16, 0, 0])
    expect(Array.from(lut.data.subarray(51, 54))).toEqual([0, 1 / 16, 0])
    expect(Array.from(lut.data.subarray(867, 870))).toEqual([0, 0, 1 / 16])
    expect(Array.from(lut.data.subarray(-3))).toEqual([1, 1, 1])
    expect(validateLUT(lut)).toEqual({ valid: true, errors: [] })
  })

  it('rejects a cube without LUT_3D_SIZE', () => {
    const content = ['TITLE "No Size"', ...identityRows(17)].join('\n')

    expect(() => parseCubeLUT(content)).toThrow(
      'Invalid .cube file: LUT_3D_SIZE not found',
    )
  })

  it.each([
    '',
    'two',
    '17.5',
    '17.0',
    '17e0',
    '17x',
    '17 33',
    'NaN',
    'Infinity',
  ])('rejects an invalid size declaration (%s) at its line', (size) => {
    expect(() => parseCubeLUT(cubeText({ size, rows: [] }))).toThrow(
      'Invalid data at line 1: LUT_3D_SIZE',
    )
  })
  it.each([0, 2, 3, 16, 29, 64])(
    'rejects unsupported grid size %i before reading any rows',
    (size) => {
      expect(() => parseCubeLUT(cubeText({ size, rows: [] }))).toThrow(
        `Unsupported LUT size at line 1: LUT_3D_SIZE ${size}`,
      )
    },
  )

  it('constructs a 17³ look only when the cube supplies exactly 4,913 rows', () => {
    const rows = identityRows(17)
    const construct = (samples: string[]) =>
      createTableLook(parseCubeLUT(cubeText({ size: 17, rows: samples })), {
        role: 'display-look',
        inputProfile: 'display-srgb',
      })
    expect(construct(rows).ok).toBe(true)
    expect(() => construct(rows.slice(1))).toThrow(
      'expected 4913 entries, got 4912',
    )
    expect(() => construct([...rows, '0 0 0'])).toThrow(
      'expected 4913 entries, got 4914',
    )
  })

  it('refuses numeric rows before LUT_3D_SIZE', () => {
    const content = [
      '0.5 0.5 0.5',
      'LUT_3D_SIZE 17',
      ...identityRows(17).slice(1),
    ].join('\n')

    expect(() => parseCubeLUT(content)).toThrow(
      'LUT_3D_SIZE not found before data at line 1',
    )
  })

  it('accepts CRLF line endings, blank lines and interleaved comments', () => {
    const rows = identityRows(17)
    const content = [
      'TITLE "Windows Export"',
      'LUT_3D_SIZE 17',
      '',
      ...rows.slice(0, 4),
      '# halfway',
      '   ',
      ...rows.slice(4),
    ].join('\r\n')
    const lut = parseCubeLUT(content)

    expect(lut.title).toBe('Windows Export')
    expect(lut.comments).toEqual(['halfway'])
    expect(Array.from(lut.data.subarray(-3))).toEqual([1, 1, 1])
  })

  it('refuses a cube with a 1D shaper instead of reading its rows as 3D entries', () => {
    const shaperRows = ['0.0 0.0 0.0', '0.5 0.5 0.5', '1.0 1.0 1.0']
    const content = [
      'LUT_1D_SIZE 3',
      'LUT_3D_SIZE 17',
      ...shaperRows,
      ...identityRows(17),
    ].join('\n')

    expect(() => parseCubeLUT(content)).toThrow(
      'Unsupported .cube file: 1D shaper LUTs (LUT_1D_SIZE) are not supported at line 1: LUT_1D_SIZE 3',
    )
  })

  it('ignores a 1D input range when no 1D shaper is declared', () => {
    const lut = parseCubeLUT(
      ['LUT_1D_INPUT_RANGE 0.0 1.0', cubeText(), 'LUT_1D_INPUT_RANGE 0 2'].join(
        '\n',
      ),
    )

    expect(lut.size).toBe(17)
    expect(lut.data.length).toBe(17 ** 3 * 3)
    expect(lut.domainMax).toEqual([1, 1, 1])
  })
})

describe('parseCubeLUT table declarations', () => {
  const rows = identityRows(17)

  it.each([
    ['LUT_3D_SIZE 17', 'LUT_3D_SIZE 17'],
    ['LUT_3D_SIZE 33', 'LUT_3D_SIZE 17'],
    ['LUT_1D_SIZE 3', 'LUT_1D_SIZE 3'],
    ['DOMAIN_MIN 0 0 0', 'DOMAIN_MIN 0 0 0'],
    ['DOMAIN_MIN 0.5 0.5 0.5', 'DOMAIN_MIN 0 0 0'],
    ['DOMAIN_MIN 0 0 0', 'DOMAIN_MIN 0.5 0.5 0.5'],
    ['DOMAIN_MAX 1 1 1', 'DOMAIN_MAX 1 1 1'],
    ['DOMAIN_MAX 2 2 2', 'DOMAIN_MAX 1 1 1'],
    ['LUT_3D_INPUT_RANGE 0 1', 'LUT_3D_INPUT_RANGE 0 1'],
    ['LUT_3D_INPUT_RANGE 0 2', 'LUT_3D_INPUT_RANGE 0 1'],
  ])('refuses %s followed by %s at the second declaration', (first, second) => {
    const keyword = second.split(' ')[0]
    const size = keyword === 'LUT_3D_SIZE' ? [] : ['LUT_3D_SIZE 17']
    const text = [
      first,
      '# between declarations',
      second,
      ...size,
      ...rows,
    ].join('\n')
    expect(() => parseCubeLUT(text)).toThrow(
      `Repeated ${keyword} at line 3: ${second}`,
    )
  })

  it('identifies a second shaper declaration after its data', () => {
    const text = ['LUT_1D_SIZE 3', '0 0 0', 'LUT_1D_SIZE 17'].join('\n')
    expect(() => parseCubeLUT(text)).toThrow(
      'LUT_1D_SIZE follows RGB data at line 3: LUT_1D_SIZE 17',
    )
  })

  it.each([
    'LUT_3D_SIZE 17',
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 1 1 1',
    'LUT_3D_INPUT_RANGE 0 1',
    'LUT_1D_SIZE 3',
  ])('refuses %s after the first or last RGB row', (directive) => {
    const keyword = directive.split(' ')[0]
    for (const count of [1, rows.length]) {
      const text = [
        'LUT_3D_SIZE 17',
        ...rows.slice(0, count),
        directive,
        ...rows.slice(count),
      ].join('\n')
      expect(() => parseCubeLUT(text)).toThrow(
        `${keyword} follows RGB data at line ${count + 2}: ${directive}`,
      )
    }
  })

  it('reads distinct compatible directives in either header order', () => {
    const header = [
      'LUT_3D_SIZE 17',
      'DOMAIN_MIN -1 -1 -1',
      'LUT_3D_INPUT_RANGE -1 2',
      'DOMAIN_MAX 2 2 2',
    ]
    for (const ordered of [header, [...header].reverse()]) {
      const parsed = parseCubeLUT([...ordered, ...rows].join('\n'))
      expect(parsed.size).toBe(17)
      expect(parsed.domainMin).toEqual([-1, -1, -1])
      expect(parsed.domainMax).toEqual([2, 2, 2])
    }
  })
})

describe('parseCubeLUT LUT_3D_INPUT_RANGE', () => {
  it('reads the 3D input range as the domain of every channel', () => {
    const lut = parseCubeLUT(
      ['LUT_3D_INPUT_RANGE -0.25 1.5e0', cubeText()].join('\n'),
    )

    expect(lut.domainMin).toEqual([-0.25, -0.25, -0.25])
    expect(lut.domainMax).toEqual([1.5, 1.5, 1.5])
  })

  it('accepts an input range that agrees with the DOMAIN lines', () => {
    const lut = parseCubeLUT(
      [
        'LUT_3D_INPUT_RANGE 0 2',
        cubeText({ domainMin: '0 0 0', domainMax: '2 2 2' }),
      ].join('\n'),
    )

    expect(lut.domainMax).toEqual([2, 2, 2])
  })

  it('refuses an input range that contradicts the DOMAIN lines', () => {
    const content = [
      'LUT_3D_INPUT_RANGE 0 2',
      cubeText({ domainMin: '0 0 0', domainMax: '1 1 1' }),
    ].join('\n')

    expect(() => parseCubeLUT(content)).toThrow(
      'Invalid .cube file: LUT_3D_INPUT_RANGE contradicts DOMAIN_MIN/DOMAIN_MAX',
    )
  })

  it.each(['0', '0 1 2', '0 1e999', '0 1tail', 'NaN 1'])(
    'refuses invalid 3D input range %s',
    (range) => {
      const line = `LUT_3D_INPUT_RANGE ${range}`
      expect(() => parseCubeLUT([line, cubeText()].join('\n'))).toThrow(
        `Invalid data at line 1: ${line}`,
      )
    },
  )
})

describe('parseCubeLUT DOMAIN', () => {
  it('defaults to the unit domain when DOMAIN lines are absent', () => {
    const lut = parseCubeLUT(cubeText())

    expect(lut.domainMin).toEqual([0, 0, 0])
    expect(lut.domainMax).toEqual([1, 1, 1])
  })

  it('reads per-channel DOMAIN_MIN and DOMAIN_MAX including signed exponents', () => {
    const lut = parseCubeLUT(
      cubeText({
        domainMin: '-0.125 0 -1.5e-1',
        domainMax: '1.5 2E0 +4.0',
      }),
    )

    expect(lut.domainMin).toEqual([-0.125, 0, -0.15])
    expect(lut.domainMax).toEqual([1.5, 2, 4])
  })

  it.each(['DOMAIN_MIN', 'DOMAIN_MAX'])(
    'requires exactly three finite values for %s',
    (keyword) => {
      for (const value of [
        'malformed',
        '0 0',
        '0 0 1 1',
        '0 0 1e999',
        '0 0 NaN',
        '0 0 1foo',
      ]) {
        const line = `${keyword} ${value}`
        expect(() => parseCubeLUT([line, cubeText()].join('\n'))).toThrow(
          `Invalid data at line 1: ${line}`,
        )
      }
    },
  )

  it('refuses a malformed known directive alongside a valid size and domain', () => {
    for (const line of [
      'LUT_3D_SIZE=bad 17',
      'DOMAIN_MIN=bad 0 0 0',
      'DOMAIN_MAX: 1 1 1',
    ]) {
      expect(() => parseCubeLUT([line, cubeText()].join('\n'))).toThrow(
        `Invalid data at line 1: ${line}`,
      )
    }
  })

  it('reads DOMAIN lines that follow LUT_3D_SIZE', () => {
    const content = [
      'LUT_3D_SIZE 17',
      'DOMAIN_MIN 0 0 0',
      'DOMAIN_MAX 4 4 4',
      ...identityRows(17),
    ].join('\n')

    expect(parseCubeLUT(content).domainMax).toEqual([4, 4, 4])
  })
})

describe('parseCubeLUT title and comments', () => {
  it('reads quoted and unquoted TITLE values', () => {
    expect(parseCubeLUT(cubeText({ title: 'Kodak 2383 Print' })).title).toBe(
      'Kodak 2383 Print',
    )
    const unquoted = ['TITLE Plain Name', cubeText()].join('\n')
    expect(parseCubeLUT(unquoted).title).toBe('Plain Name')
  })

  it('falls back to the source name without its .cube extension, then to Untitled LUT', () => {
    const named = parseCubeLUT(cubeText(), { sourceName: 'Teal Orange.CUBE' })
    const emptyTitle = parseCubeLUT(cubeText({ title: '' }), {
      sourceName: 'Empty Title.cube',
    })

    expect(named.title).toBe('Teal Orange')
    expect(named.sourceName).toBe('Teal Orange.CUBE')
    expect(emptyTitle.title).toBe('Empty Title')
    expect(parseCubeLUT(cubeText()).title).toBe('Untitled LUT')
    expect(parseCubeLUT(cubeText()).sourceName).toBeUndefined()
  })

  it('keeps comment text in order and drops markers and empty comments', () => {
    const content = [
      '# Created by Resolve',
      '##   Double marker',
      '#',
      '#    ',
      '#NoSpace',
      cubeText(),
    ].join('\n')

    expect(parseCubeLUT(content).comments).toEqual([
      'Created by Resolve',
      'Double marker',
      'NoSpace',
    ])
  })
})

describe('parseCubeLUT numeric rows', () => {
  it('accepts signed, leading-dot and exponent forms', () => {
    const rows = identityRows(17)
    rows[1] = '+.5 -0.25 1.0e-5'
    rows[2] = '5. 1E+1 -2e-2'
    const lut = parseCubeLUT(cubeText({ rows }))

    expect(lut.data[3]).toBe(0.5)
    expect(lut.data[4]).toBe(-0.25)
    expect(lut.data[5]).toBeCloseTo(1e-5, 10)
    expect(Array.from(lut.data.subarray(6, 9))).toEqual([
      5,
      10,
      Math.fround(-0.02),
    ])
  })

  it('preserves full-line and inline comments and ignores unknown keywords in the header and body', () => {
    const rows = identityRows(17)
    rows[1] = '0.5 0.25 0.125 # inline note'
    const content = [
      'VENDOR_FORMAT 123',
      'EXTERNAL-CAMERA: optional keyword',
      'TITLE "Grain #4"',
      'DOMAIN_MIN 0 0 0 # lower bound',
      'LUT_3D_SIZE 17 # grid',
      ...rows,
      'LUT_3D_SIZE_VENDOR_TAG 1',
      'DOMAIN_MAX_TAG custom value',
    ].join('\n')
    const lut = parseCubeLUT(content)
    expect(lut.title).toBe('Grain #4')
    expect(lut.comments).toEqual([])
    expect(Array.from(lut.data.subarray(3, 6))).toEqual([0.5, 0.25, 0.125])
  })

  it.each([
    '0.5 abc 0.5',
    '0.5 0.5',
    '0.5 0.5 0.5abc',
    '0x1 0 0',
    '0.5,0.5,0.5',
    'NaN NaN NaN',
    'Infinity',
    '-Infinity 0 0',
    '+inf 0 0',
    '0.1 0.2 0.3 0.4',
    '0 0 0 trailing',
    '. 0 0',
    '+. 0 0',
    '1e 0 0',
    '1e+ 0 0',
    '0.5 0.5 0.5.',
  ])(
    'refuses a malformed row (%s) in place and after a complete table',
    (row) => {
      const rows = identityRows(17)
      const declaration = {
        role: 'display-look',
        inputProfile: 'display-srgb',
      } as const
      const construct = (samples: string[]) =>
        createTableLook(parseCubeLUT(cubeText({ rows: samples })), declaration)
      expect(() => construct([row, ...rows.slice(1)])).toThrow(
        `Invalid data at line 3: ${row}`,
      )
      expect(() => construct([...rows, row])).toThrow(
        `Invalid data at line 4916: ${row}`,
      )
    },
  )
})

describe('parseCubeLUT sample reading', () => {
  function seeded(seed: number) {
    return () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
  }

  // Every decimal form the grammar allows, up to 20 significant digits and
  // exponents beyond ±22, between separators and line ends of every kind.
  function decimal(next: () => number): string {
    const pick = <T>(choices: readonly T[]) =>
      choices[Math.floor(next() * choices.length)]
    const digits = (count: number) => {
      let text = ''
      for (let index = 0; index < count; index++)
        text += Math.floor(next() * 10)
      return text
    }
    const significant = 1 + Math.floor(next() * 20)
    const point = Math.floor(next() * (significant + 1))
    const body = `${pick(['', '0', '000'])}${digits(significant)}`
    const integer = body.slice(0, body.length - significant + point)
    const fraction = body.slice(body.length - significant + point)
    const mantissa = pick([
      `${integer || '0'}.${fraction}`,
      `${integer}.${fraction}${pick(['', '0', '00000'])}`,
      fraction ? `.${fraction}` : `${integer}.`,
      `${integer}${fraction}`,
    ])
    const exponent = pick([
      '',
      '',
      `e${Math.floor(next() * 31) - 15}`,
      `E+${Math.floor(next() * 10)}`,
      `e-${Math.floor(next() * 30)}`,
    ])
    return `${pick(['', '', '+', '-'])}${mantissa}${exponent}`
  }

  // A double halfway between two float32 values, as its shortest decimal:
  // float32 rounding breaks the tie to even only when the reader reaches
  // that double exactly, so a reader one double away rounds it the other way.
  function halfway(next: () => number): string {
    const octave = 2 ** (Math.floor(next() * 72) - 22)
    const step = octave / 2 ** 23
    const value = octave + Math.floor(next() * 2 ** 23) * step + step / 2
    const sign = next() < 0.5 ? '' : '-'
    return `${sign}${next() < 0.5 ? String(value) : value.toExponential()}`
  }

  it('reads every sample as Number rounds it to float32, rows in place', () => {
    const next = seeded(5)
    const sample = () => (next() < 0.5 ? decimal(next) : halfway(next))
    const samples: string[] = []
    const rows = Array.from({ length: 17 ** 3 }, () => {
      const row = [sample(), sample(), sample()]
      samples.push(...row)
      const separator = () =>
        ['  ', '\t', ' \t', '\u00A0', '\f', ' '][Math.floor(next() * 6)]
      return `${next() < 0.1 ? '\t' : ''}${row[0]}${separator()}${row[1]}${separator()}${row[2]}${next() < 0.05 ? ' # note' : ''}${next() < 0.1 ? ' ' : ''}`
    })
    const lines = cubeText({ rows }).split('\n')
    const lut = parseCubeLUT(
      lines
        .map((line, index) =>
          index < lines.length - 1 && next() < 0.3 ? `${line}\r` : line,
        )
        .join('\n'),
    )
    const differing = samples.filter(
      (sample, index) =>
        !Object.is(lut.data[index], Math.fround(Number(sample))),
    )
    expect(differing).toEqual([])
  })

  it('reports the table’s shape before a sample it cannot hold', () => {
    const rows = identityRows(17).slice(1)
    rows[5] = '1e39 0 0'
    expect(() => parseCubeLUT(cubeText({ rows }))).toThrow(
      'expected 4913 entries, got 4912',
    )
    expect(() => parseCubeLUT(cubeText({ rows: [...rows, '0 0 0'] }))).toThrow(
      'Invalid data at line 8: 1e39 0 0',
    )
  })
})

describe('parseCubeLUT decimal precision', () => {
  const twentyDigits = '12345678901234567891'
  const token = (digits: string) =>
    `-000.00${digits}000E+00000000000000000000002`

  it('accepts 20 significant digits in samples and domain bounds', () => {
    const value = token(twentyDigits)
    const rows = identityRows(17)
    rows[0] = `0 0 ${value}`
    const lut = parseCubeLUT(
      cubeText({
        size: '00000000000000000000017',
        domainMin: `0 ${value} 0`,
        domainMax: `${value} 1 1`,
        rows,
      }),
    )
    expect(lut.size).toBe(17)
    expect(lut.domainMin[1]).toBe(Number(value))
    expect(lut.domainMax[0]).toBe(Number(value))
    expect(lut.data[2]).toBe(Math.fround(Number(value)))
  })

  const longDigits = `${twentyDigits}1`
  const longValue = token(longDigits)
  it.each([
    [
      'table sample',
      cubeText({ rows: [`0 0 ${longValue}`, ...identityRows(17).slice(1)] }),
      3,
    ],
    ['DOMAIN_MIN', cubeText({ domainMin: `0 ${longValue} 0` }), 1],
    ['DOMAIN_MAX', cubeText({ domainMax: `${longValue} 1 1` }), 1],
    ['LUT_3D_SIZE', cubeText({ size: longDigits }), 1],
    [
      'LUT_3D_INPUT_RANGE min',
      `LUT_3D_INPUT_RANGE ${longValue} 1\n${cubeText()}`,
      1,
    ],
    [
      'LUT_3D_INPUT_RANGE max',
      `LUT_3D_INPUT_RANGE 0 ${longValue}\n${cubeText()}`,
      1,
    ],
  ] as const)(
    'refuses a 21-significant-digit %s as invalid data',
    (_field, cube, line) => {
      expect(() => parseCubeLUT(cube)).toThrow(
        `Invalid data at line ${line}: ${cube.split('\n')[line - 1]}`,
      )
    },
  )
})

describe('parseCubeLUT non-finite values', () => {
  it.each(['1e999', '1e39', '-1e39'])(
    'rejects a sample that overflows finite float32 (%s)',
    (value) => {
      const row = `${value} 0 0`
      expect(() =>
        parseCubeLUT(cubeText({ rows: [row, ...identityRows(17).slice(1)] })),
      ).toThrow(`Invalid data at line 3: ${row}`)
    },
  )

  it('accepts negative and above-one values as finite data', () => {
    const rows = identityRows(17)
    rows[0] = '-0.05 1.25 0'
    const lut = parseCubeLUT(cubeText({ rows, size: 17 }))

    expect(Array.from(lut.data.subarray(0, 3))).toEqual([
      Math.fround(-0.05),
      1.25,
      0,
    ])
    expect(validateLUT(lut).valid).toBe(true)
  })
})

describe('parseCubeLUT profile metadata', () => {
  it('confirms a full structured contract from LUMAFORGE_ comments', () => {
    const lut = parseCubeLUT(
      cubeText({ title: 'Trusted', comments: V_LOG_TO_REC709_METADATA }),
      { sourceName: 'renamed.cube' },
    )

    expect(lut.profileResolution).toMatchObject({
      kind: 'confirmed',
      confidence: 'metadata',
      contract: {
        inputGamut: 'v-gamut',
        inputTransfer: 'v-log',
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'bt709',
        outputRange: 'full',
      },
    })
  })

  it('parses an incomplete contract but leaves it unconfirmed', () => {
    const lut = parseCubeLUT(
      cubeText({
        title: 'Incomplete',
        comments: [
          'LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
          'LUMAFORGE_ROLE=display-look',
        ],
      }),
    )

    expect(lut.data.length).toBe(17 ** 3 * 3)
    expect(lut.profileResolution.kind).not.toBe('confirmed')
  })

  it('resolves an unmarked cube as unknown', () => {
    const lut = parseCubeLUT(cubeText({ title: 'Client Look' }), {
      sourceName: 'client-look.cube',
    })

    expect(lut.profileResolution).toEqual({ kind: 'unknown' })
  })

  it('recommends but does not confirm a profile named only in the file name', () => {
    const lut = parseCubeLUT(cubeText({ title: 'Generated' }), {
      sourceName: 'SLog3_SGamut3Cine_to_Rec709.cube',
    })

    expect(lut.profileResolution).toMatchObject({
      kind: 'recommended',
      recommendations: expect.arrayContaining([
        expect.objectContaining({ id: 'sony-sgamut3cine-slog3' }),
      ]),
    })
  })
})

it('reads only a listed Photo Style directly below TITLE and keeps a recorded generic interpretation', () => {
  const title = 'TITLE "Camera"'
  const tag = '#LUMIXPHOTOSTYLE VLOG'
  const rows = ['LUT_3D_SIZE 2', ...Array.from({ length: 8 }).fill('0 0 0')]
  const cube = (...header: string[]) => [...header, ...rows].join('\n')
  for (const style of ['VLOG', 'STD', 'LCLASG', 'HLG', '2100HLG', '2100HLGF'])
    expect(
      parseCubeLUT(cube(title, `#LUMIXPHOTOSTYLE ${style}`)).lumixPhotoStyle,
    ).toBe(style)
  for (const malformed of [
    cube(tag, title),
    cube(title, '', tag),
    cube(title, '#LUMIXPHOTOSTYLE TYPO'),
    cube('TITLE "#LUMIXPHOTOSTYLE VLOG"'),
    cube(title, tag, tag),
    `${cube(title)}\n${tag}`,
    `${cube(title)} ${tag}`,
    cube(title, '#LUMIXPHOTOSTYLE\tSTD'),
  ])
    expect(() => parseCubeLUT(malformed, { format: 'lumix-cube' })).toThrow(
      /lumix-photo-style-invalid/,
    )
  const generic = [
    title,
    tag,
    'LUT_3D_SIZE 17',
    '0 0 0\n'.repeat(17 ** 3),
  ].join('\n')
  expect(parseCubeLUT(generic, { format: 'cube' }).lumixPhotoStyle).toBe('VLOG')
  expect(
    parseCubeLUT(generic, { recordedFormat: 'cube' }).lumixPhotoStyle,
  ).toBeUndefined()
})
