import type { LookEngine } from './look-engine'
import { createLookEngine } from './look-engine'

/**
 * Stands in for `look-engine-client` where a test page has no worker: the
 * same ingest rules, run in the test's thread. Mock the client with this
 * module, `vi.mock('~/lib/looks/look-engine-client', () =>
 * import('~/lib/looks/look-engine.fixture'))`.
 */
export function createWorkerLookEngine(): LookEngine {
  return createLookEngine()
}
