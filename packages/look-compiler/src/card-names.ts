// LUMIX card names. A camera reads a LUT Library file from the card root
// under an alphanumeric basename of at most eight characters on FAT32
// (DC-L10 Operating Instructions, LUT Library):
// https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html
// The rule imports nothing, so a page names files without the compiler.

/** The card's spelling of a LUMIX card name, or null for a name a card cannot hold. */
export function canonicalLumixCardFilename(name: string): string | null {
  if (!/^[a-z0-9]{1,8}\.cube$/i.test(name)) return null
  const filename = name.toUpperCase()
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\./.test(filename)
    ? null
    : filename
}

/**
 * The card name for a title: its alphanumeric stem, then the stem with a
 * digest suffix, avoiding the names `occupied` by other digests.
 */
export function cardFilename(
  title: string,
  digest: string,
  occupied?: ReadonlyMap<string, string | null>,
): string {
  const stem = title.normalize('NFKD').replace(/[^a-z0-9]/gi, '') || 'LOOK'
  const unavailable = new Set<string>()
  for (const [name, hash] of occupied ?? []) {
    const filename = canonicalLumixCardFilename(name)
    if (filename && hash !== digest) unavailable.add(filename)
  }
  let suffix = ''
  for (let attempt = 0; ; attempt++) {
    const name = `${stem.slice(0, 8 - suffix.length)}${suffix}.CUBE`
    const filename = canonicalLumixCardFilename(name)
    if (filename && !unavailable.has(filename)) return filename
    suffix =
      attempt === 0
        ? digest.slice(0, 4)
        : (digest.slice(0, 3) + attempt.toString(36)).slice(-8)
  }
}

/**
 * The entries of a card root that spell a card name: a card folds case, so
 * none leaves the name free, one may hold the file, and two occupy it.
 */
export function cardEntriesNamed(
  entries: Iterable<string>,
  filename: string,
): string[] {
  return [...entries].filter(
    (entry) => canonicalLumixCardFilename(entry) === filename,
  )
}

/**
 * Give an artifact a card name: offer each name the rule gives the title
 * and digest, in order, until `attempt` takes one. A name `attempt` turns
 * down (held by another file or claimed by another digest) is never
 * offered again.
 */
export async function assignCardFilename<T>(
  title: string,
  digest: string,
  attempt: (filename: string) => Promise<T | null>,
): Promise<T> {
  const unavailable = new Map<string, null>()
  for (;;) {
    const filename = cardFilename(title, digest, unavailable)
    const taken = await attempt(filename)
    if (taken !== null) return taken
    unavailable.set(filename, null)
  }
}
