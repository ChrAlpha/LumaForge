import {
  createStreamingSha256,
  sourceContentIdFromBytes,
} from '@lumaforge/render-engine/manifest'

/**
 * The largest Blob read whole into the platform digest, which runs several
 * times faster than the JS hasher. A larger one, such as the RAW source of a
 * high-resolution body, streams instead, so it is never held whole.
 */
const WHOLE_BLOB_DIGEST_MAX_BYTES = 64 * 1024 * 1024

/**
 * SHA-256 of a Blob or File on the calling thread. Up to
 * `WHOLE_BLOB_DIGEST_MAX_BYTES` the bytes are read once and digested whole;
 * beyond that they stream chunk by chunk. A RAW source is tens of megabytes:
 * off a worker, use `sha256OfBlobOffThread`.
 */
export async function sha256OfBlob(blob: Blob): Promise<string> {
  if (blob.size <= WHOLE_BLOB_DIGEST_MAX_BYTES) {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return (await sourceContentIdFromBytes(bytes)).sha256
  }
  const hasher = createStreamingSha256()
  const reader = blob.stream().getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      hasher.update(value)
    }
  } finally {
    reader.releaseLock()
  }
  return hasher.digestHex()
}
