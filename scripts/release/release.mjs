// Releases the public workspace packages from what this checkout builds:
// plans the release, packs each version npm lacks, installs those tarballs
// with the versions npm already holds in a scratch project, as a consumer
// gets them, and runs the CLI and the MCP server from it; with `--publish`
// it uploads each new version, in dependency order, from its tested
// tarball.
//
//   node scripts/release/release.mjs            everything but the upload
//   node scripts/release/release.mjs --publish  uploads what npm lacks
//
// Run it after the packages are built and tested (the Release workflow does
// both). A release refuses while any package has entries under Unreleased:
// the release commit moves them under dated version headings, so every
// published version says what it holds and depends on released versions.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import {
  fixtureCachePath,
  readFixtureLock,
  selectFixtures,
} from '../../packages/luma-raw-runtime/fixtures/scripts/fixture-registry.mjs'

const run = promisify(execFile)
const root = path.resolve(import.meta.dirname, '../..')

/** Every workspace package under `packages/`, with its workspace dependencies. */
export async function readWorkspacePackages(rootDir = root) {
  const packagesDir = path.join(rootDir, 'packages')
  const packages = []
  for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(packagesDir, entry.name)
    let text
    try {
      text = await readFile(path.join(dir, 'package.json'), 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    const manifest = JSON.parse(text)
    // What a consumer installs; a dev dependency is bundled or unused.
    const ranges = { ...manifest.peerDependencies, ...manifest.dependencies }
    packages.push({
      dir,
      directory: `packages/${entry.name}`,
      name: manifest.name,
      version: manifest.version,
      private: manifest.private === true,
      repository: manifest.repository ?? null,
      dependencies: Object.keys(ranges).filter((name) =>
        String(ranges[name]).startsWith('workspace:'),
      ),
    })
  }
  return packages
}

/** A GitHub repository URL as owner/name, whatever its spelling. */
function repositorySlug(url) {
  return String(url)
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/^https:\/\/github\.com\//, '')
    .toLowerCase()
}

/** The public packages, each after the workspace packages it depends on. */
export function releaseOrder(packages) {
  const byName = new Map(packages.map((entry) => [entry.name, entry]))
  const order = []
  const state = new Map()
  const visit = (entry) => {
    if (state.get(entry.name) === 'done') return
    if (state.get(entry.name) === 'visiting')
      throw new Error(`Workspace dependency cycle through ${entry.name}.`)
    state.set(entry.name, 'visiting')
    for (const name of entry.dependencies) visit(byName.get(name))
    state.set(entry.name, 'done')
    order.push(entry)
  }
  for (const entry of [...packages].sort((a, b) => a.name.localeCompare(b.name)))
    if (!entry.private) visit(entry)
  return order.filter((entry) => !entry.private)
}

/** The lines under a CHANGELOG's `## Unreleased` heading, up to the next one. */
export function unreleasedEntries(changelog) {
  const lines = changelog.split('\n')
  const start = lines.findIndex((line) => line.trim() === '## Unreleased')
  if (start < 0) return []
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .filter((line) => line.trim() !== '')
}

export function hasVersionHeading(changelog, version) {
  const escaped = version.replaceAll('.', '\\.')
  return new RegExp(`^## ${escaped} - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(changelog)
}

/** A prerelease goes out as `next`, so `latest` stays on a release. */
export function distTag(version) {
  return version.includes('-') ? 'next' : 'latest'
}

/**
 * What the release publishes and why it would refuse. `published(name,
 * version)` answers whether npm holds that version.
 */
export async function planRelease(packages, { readChangelog, published, repositoryUrl }) {
  const order = releaseOrder(packages)
  const byName = new Map(packages.map((entry) => [entry.name, entry]))
  const refusals = []
  const entries = []
  for (const entry of order) {
    const changelog = await readChangelog(entry)
    const unreleased = unreleasedEntries(changelog)
    if (unreleased.length > 0)
      refusals.push(`${entry.name}: its CHANGELOG has entries under Unreleased.`)
    const publish = !(await published(entry.name, entry.version))
    if (publish && !hasVersionHeading(changelog, entry.version))
      refusals.push(
        `${entry.name} ${entry.version}: its CHANGELOG has no dated heading for this version.`,
      )
    for (const name of entry.dependencies)
      if (byName.get(name).private)
        refusals.push(`${entry.name}: depends on the private package ${name}.`)
    // npm accepts a provenance statement only for the repository it names.
    if (
      repositorySlug(entry.repository?.url) !== repositorySlug(repositoryUrl) ||
      entry.repository?.directory !== entry.directory
    )
      refusals.push(
        `${entry.name}: its package.json repository is not ${repositoryUrl}, directory ${entry.directory}.`,
      )
    entries.push({ ...entry, publish })
  }
  return { entries, refusals }
}

export function integrityOf(bytes) {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`
}

/**
 * Uploads each planned version in order. A version whose integrity the
 * registry already reports as the packed one is there (a rerun after a lost
 * answer); after every upload, answered or not, the registry must come to
 * report the packed integrity. A new version can take a while to show, so
 * the read-back asks again, `attempts` times, `interval` apart.
 */
export async function publishEntries(
  entries,
  { upload, registryIntegrity, log, wait = sleep, attempts = 30, interval = 10_000 },
) {
  for (const entry of entries.filter((candidate) => candidate.publish)) {
    const before = await registryIntegrity(entry.name, entry.version)
    if (before === entry.integrity) {
      log(`${entry.name} ${entry.version}: already on npm with the packed bytes.`)
      continue
    }
    if (before !== null)
      throw new Error(
        `${entry.name} ${entry.version}: npm holds other bytes for this version.`,
      )
    let failure = null
    try {
      await upload(entry)
    } catch (error) {
      failure = error
    }
    let after = await registryIntegrity(entry.name, entry.version)
    for (let attempt = 1; after === null && attempt < attempts; attempt += 1) {
      await wait(interval)
      after = await registryIntegrity(entry.name, entry.version)
    }
    if (after !== entry.integrity)
      throw new Error(
        `${entry.name} ${entry.version}: npm reports ${after ?? 'no version'} after the upload, not the packed ${entry.integrity}.`,
        { cause: failure ?? undefined },
      )
    log(`${entry.name} ${entry.version}: published and read back.`)
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The integrity the registry reports for a version, or null when it has
 * none. Asked of the registry itself, never npm's local cache, which can
 * still hold the document from before an upload.
 */
async function npmIntegrity(name, version) {
  const response = await fetch(
    `https://registry.npmjs.org/${name.replace('/', '%2f')}/${version}`,
    { headers: { 'cache-control': 'no-cache' } },
  )
  if (response.status === 404) return null
  if (!response.ok)
    throw new Error(`npm answered ${response.status} for ${name}@${version}.`)
  return (await response.json()).dist?.integrity ?? null
}

async function pack(entry, destination) {
  await run('pnpm', ['pack', '--pack-destination', destination], { cwd: entry.dir })
  const filename = `${entry.name.replace('@', '').replace('/', '-')}-${entry.version}.tgz`
  const tarball = path.join(destination, filename)
  return { tarball, integrity: integrityOf(await readFile(tarball)) }
}

/** Starts the installed MCP server and asks it for its tools. */
async function askMcpServer(bin, cwd) {
  const child = spawn(process.execPath, [bin], { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
  const replies = []
  let buffer = ''
  const answered = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (code) => reject(new Error(`lmfg-mcp exited with ${code}.`)))
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (!line.trim()) continue
        const message = JSON.parse(line)
        replies.push(message)
        if (message.id === 2) resolve(message)
      }
    })
  })
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'lumaforge-release', version: '0' },
    },
  })
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const timer = setTimeout(() => child.kill(), 60_000)
  try {
    const tools = await answered
    if (!replies[0]?.result?.serverInfo) throw new Error('lmfg-mcp did not initialize.')
    if (!(tools.result?.tools?.length > 0)) throw new Error('lmfg-mcp listed no tools.')
    return tools.result.tools.length
  } finally {
    clearTimeout(timer)
    child.removeAllListeners('exit')
    child.kill()
  }
}

/** Installs the tarballs in a scratch project and runs what they install. */
/**
 * What the scratch project installs: a version this release publishes from
 * its tarball, and one npm already holds from npm, as its consumers get it.
 */
export function installSpecs(entries) {
  return entries.map((entry) => (entry.publish ? entry.tarball : `${entry.name}@${entry.version}`))
}

/** Refuses an install whose packages came from anywhere but where `installSpecs` points. */
export function checkInstalledSources(lockfile, entries) {
  for (const entry of entries) {
    const resolved = lockfile.packages[`node_modules/${entry.name}`]?.resolved ?? ''
    const expected = entry.publish ? 'its tarball' : 'npm'
    const fromThere = entry.publish
      ? resolved.startsWith('file:')
      : resolved.startsWith('https://registry.npmjs.org/')
    if (!fromThere)
      throw new Error(`${entry.name} installed from ${resolved || 'nowhere'}, not ${expected}.`)
  }
}

/** Every file a package manifest points a consumer at: exports, bins, main and types. */
export function entryFiles(manifest) {
  const files = new Set()
  const collect = (target) => {
    if (typeof target === 'string') files.add(path.posix.normalize(target))
    else if (target && typeof target === 'object') Object.values(target).forEach(collect)
  }
  collect(manifest.exports)
  collect(typeof manifest.bin === 'string' ? manifest.bin : manifest.bin ?? null)
  collect(manifest.main ?? null)
  collect(manifest.types ?? null)
  return [...files].sort()
}

async function installAndRun(entries, log) {
  const project = await mkdtemp(path.join(tmpdir(), 'lumaforge-release-'))
  try {
    await writeFile(
      path.join(project, 'package.json'),
      `${JSON.stringify({ name: 'lumaforge-release-check', private: true, type: 'module' })}\n`,
    )
    // Revalidated, so a version published moments ago resolves.
    await run('npm', ['install', '--prefer-online', '--no-audit', '--no-fund', ...installSpecs(entries)], {
      cwd: project,
      maxBuffer: 64 * 1024 * 1024,
    })
    checkInstalledSources(JSON.parse(await readFile(path.join(project, 'package-lock.json'), 'utf8')), entries)
    for (const entry of entries) {
      const dir = path.join(project, 'node_modules', entry.name)
      const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
      for (const file of entryFiles(manifest)) {
        try {
          await readFile(path.join(dir, file))
        } catch {
          throw new Error(`${entry.name} ${entry.version} points at ${file}, which it does not hold.`)
        }
      }
    }
    log('every installed entry file is there')
    const modules = path.join(project, 'node_modules', '@lumaforge')
    const lmfgBin = path.join(modules, 'lmfg-cli', 'bin', 'lmfg.mjs')
    const workspace = path.join(project, '.lmfg')
    const lmfg = async (...args) => {
      const { stdout } = await run(process.execPath, [lmfgBin, '--workspace', workspace, '--quiet', ...args], {
        cwd: project,
        maxBuffer: 64 * 1024 * 1024,
      })
      const envelope = JSON.parse(stdout)
      if (!envelope.ok) throw new Error(`lmfg ${args.slice(0, 2).join(' ')}: ${stdout}`)
      return envelope.result
    }
    const fixturesDir = path.join(root, 'packages/luma-raw-runtime/fixtures')
    const lock = await readFixtureLock(path.join(fixturesDir, 'public.lock.json'))
    const [fixture] = selectFixtures(lock.fixtures, { purpose: 'ci-smoke' })
    const source = fixtureCachePath(fixturesDir, fixture)
    await lmfg('capabilities')
    await lmfg('inspect', source)
    const session = await lmfg('session', 'init', '--source', source)
    await lmfg('--session', session.id, 'render', 'preview', '--max-pixels', '200000')
    log(`installed lmfg renders ${fixture.file}`)
    const tools = await askMcpServer(path.join(modules, 'lmfg-mcp', 'bin', 'lmfg-mcp.mjs'), project)
    log(`installed lmfg-mcp lists ${tools} tools`)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

async function main() {
  const publishing = process.argv.includes('--publish')
  const log = (line) => console.log(line)
  const packages = await readWorkspacePackages()
  const { repository } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  const plan = await planRelease(packages, {
    repositoryUrl: repository.url,
    readChangelog: (entry) => readFile(path.join(entry.dir, 'CHANGELOG.md'), 'utf8'),
    published: async (name, version) => (await npmIntegrity(name, version)) !== null,
  })
  for (const entry of plan.entries)
    log(`${entry.name} ${entry.version}: ${entry.publish ? `to publish under ${distTag(entry.version)}` : 'on npm'}`)
  if (plan.refusals.length > 0) {
    for (const refusal of plan.refusals) console.error(refusal)
    throw new Error('The release is refused.')
  }

  const destination = path.join(root, 'release')
  await rm(destination, { recursive: true, force: true })
  await mkdir(destination, { recursive: true })
  const entries = []
  for (const entry of plan.entries)
    entries.push(entry.publish ? { ...entry, ...(await pack(entry, destination)) } : entry)
  for (const entry of entries)
    if (entry.publish) log(`${path.basename(entry.tarball)} ${entry.integrity}`)
  await installAndRun(entries, log)

  if (!publishing) {
    log('Dry run: nothing uploaded.')
    return
  }
  await publishEntries(entries, {
    log,
    registryIntegrity: npmIntegrity,
    upload: async (entry) => {
      const { stdout, stderr } = await run(
        'npm',
        ['publish', entry.tarball, '--access', 'public', '--provenance', '--tag', distTag(entry.version)],
        { maxBuffer: 64 * 1024 * 1024 },
      )
      log(`${stdout}${stderr}`.trim())
    },
  })
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
