import process from 'node:process'

import { createDeployConfig } from './config.mjs'

/** Header values by lowercased name, the way `Headers.get` matches names. */
function headersByName(headers) {
  return new Map(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  )
}

function normalizeDeployUrl(url) {
  const value = url?.trim()
  if (!value) throw new Error('DEPLOY_URL is required for deploy smoke checks.')
  return value.replace(/\/+$/g, '')
}

function joinDeployUrl(baseUrl, path) {
  return `${baseUrl}/${path.replace(/^\/+/g, '')}`
}

function isVercelDeployment(url, env) {
  if (env.DEPLOY_TARGET === 'vercel') return true

  try {
    return new URL(url).hostname.endsWith('.vercel.app')
  } catch {
    return false
  }
}

function createRequestOptions(url, env) {
  const options = {
    method: 'HEAD',
    redirect: 'follow',
  }
  const bypassSecret = env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim()
  if (bypassSecret && isVercelDeployment(url, env)) {
    options.headers = {
      'x-vercel-protection-bypass': bypassSecret,
    }
  }

  return options
}

async function head(fetchImpl, url, env) {
  const response = await fetchImpl(url, createRequestOptions(url, env))
  if (!response.ok) {
    if (response.status === 401 && isVercelDeployment(url, env)) {
      throw new Error(
        'Vercel Deployment Protection returned HTTP 401. Configure VERCEL_AUTOMATION_BYPASS_SECRET as a GitHub Actions secret and Vercel Protection Bypass for Automation secret.',
      )
    }

    throw new Error(
      `Deploy smoke check failed for ${url}: HTTP ${response.status}`,
    )
  }
  return response.headers
}

async function assertIsolationHeaders(fetchImpl, url, label, env, required) {
  const headers = await head(fetchImpl, url, env)

  for (const [header, expected] of required) {
    const actual = headers.get(header)
    if (actual !== expected) {
      throw new Error(
        `${label} is missing ${header}: expected ${expected}, received ${actual ?? 'null'}.`,
      )
    }
  }
}

async function assertWasmContentType(fetchImpl, url, env, expected) {
  const headers = await head(fetchImpl, url, env)
  const contentType = headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes(expected.toLowerCase())) {
    throw new Error(
      `${url} must be served as ${expected}, received ${contentType || 'null'}.`,
    )
  }
}

/**
 * Checks a deployment against the deploy config: the isolation headers on
 * the root and the RAW route, and the wasm content type on every native
 * `.wasm` asset a build ships.
 */
export async function smokeDeployUrl(
  url,
  fetchImpl = globalThis.fetch,
  env = process.env,
  config = createDeployConfig(),
) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError(
      'A Fetch implementation is required for deploy smoke checks.',
    )
  }

  const baseUrl = normalizeDeployUrl(url)
  const isolation = headersByName(config.crossOriginIsolationHeaders)
  await assertIsolationHeaders(
    fetchImpl,
    joinDeployUrl(baseUrl, '/'),
    'Root',
    env,
    isolation,
  )
  await assertIsolationHeaders(
    fetchImpl,
    joinDeployUrl(baseUrl, '/raw'),
    'Raw route',
    env,
    isolation,
  )

  const wasmType = headersByName(config.wasmHeaders).get('content-type')
  for (const asset of config.nativeAssets) {
    if (!asset.endsWith('.wasm')) continue
    await assertWasmContentType(
      fetchImpl,
      joinDeployUrl(baseUrl, asset),
      env,
      wasmType,
    )
  }
}

if (import.meta.main) {
  await smokeDeployUrl(process.env.DEPLOY_URL)
  console.log('Deploy smoke checks passed.')
}
