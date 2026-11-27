import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runCli } from '../cli'

export const PACKAGE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
)
export {
  describeWithFixture,
  FIXTURE_PATH,
} from '../test-support/describe-with-fixture'

export type CliRun = {
  code: number
  stdout: string
  stderr: string
  /** Parsed JSON envelope (json mode) or the last NDJSON line (ndjson mode). */
  envelope: Record<string, unknown> & {
    ok?: boolean
    result?: Record<string, unknown>
    error?: Record<string, unknown>
  }
  lines: Array<Record<string, unknown>>
}

export function createCliHarness(cwd: string) {
  return {
    async run(...argv: string[]): Promise<CliRun> {
      const out: string[] = []
      const err: string[] = []
      const code = await runCli(argv, {
        stdout: (s) => {
          out.push(s)
        },
        stderr: (s) => {
          err.push(s)
        },
        cwd,
      })
      const stdout = out.join('')
      const lines = stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
      return {
        code,
        stdout,
        stderr: err.join(''),
        envelope: (lines.at(-1) ?? {}) as CliRun['envelope'],
        lines,
      }
    },
  }
}

export function identityCube(comments: string[]): string {
  const rows: string[] = []
  for (let b = 0; b < 17; b += 1) {
    for (let g = 0; g < 17; g += 1) {
      for (let r = 0; r < 17; r += 1) rows.push(`${r / 16} ${g / 16} ${b / 16}`)
    }
  }
  return [
    'TITLE "Identity"',
    ...comments.map((c) => `# ${c}`),
    'LUT_3D_SIZE 17',
    ...rows,
  ].join('\n')
}
