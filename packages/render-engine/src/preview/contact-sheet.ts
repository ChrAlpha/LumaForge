// Contact-sheet composition.
//
// CPU-only grid composer. Takes N RGBA tiles + a grid spec, paints them
// into one big RGBA buffer that callers can hand to
// `encodePreviewFrameToJpeg` for an agent-visible thumbnail of an entire
// candidate sweep.

export type ContactSheetTile = {
  /** RGBA8. Length must be `width * height * 4`. */
  readonly rgba: Uint8ClampedArray | Uint8Array
  readonly width: number
  readonly height: number
}

export type ComposeContactSheetInput = {
  readonly tiles: readonly ContactSheetTile[]
  readonly cols: number
  readonly rows: number
  /** Per-tile target width/height inside the sheet (no resampling at v1 — tiles must already be this size). */
  readonly tileWidth: number
  readonly tileHeight: number
  /** Gap between tiles in pixels. Default 0. */
  readonly gap?: number
  /** Background RGB fill for empty cells. Default opaque black [0,0,0]. */
  readonly background?: readonly [number, number, number]
}

export type ContactSheet = {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8ClampedArray
}

export function composeContactSheet(
  input: ComposeContactSheetInput,
): ContactSheet {
  const { tiles, cols, rows, tileWidth, tileHeight } = input
  if (
    !Number.isInteger(cols) ||
    cols <= 0 ||
    !Number.isInteger(rows) ||
    rows <= 0
  ) {
    throw new Error('CONTACT_SHEET_INVALID_GRID')
  }
  if (
    !Number.isInteger(tileWidth) ||
    tileWidth <= 0 ||
    !Number.isInteger(tileHeight) ||
    tileHeight <= 0
  ) {
    throw new Error('CONTACT_SHEET_INVALID_TILE_SIZE')
  }
  const gap = Math.max(0, Math.floor(input.gap ?? 0))
  const bg = input.background ?? [0, 0, 0]

  const sheetWidth = cols * tileWidth + (cols - 1) * gap
  const sheetHeight = rows * tileHeight + (rows - 1) * gap
  const rgba = new Uint8ClampedArray(sheetWidth * sheetHeight * 4)
  // Pre-fill background (opaque): the first pixel takes the clamped fill,
  // then every pixel copies its four bytes as one word.
  rgba[0] = bg[0]
  rgba[1] = bg[1]
  rgba[2] = bg[2]
  rgba[3] = 255
  const words = new Uint32Array(rgba.buffer)
  words.fill(words[0])
  // A byte view, so each tile row is one memory copy rather than a
  // per-element conversion between the two array kinds.
  const sheet = new Uint8Array(rgba.buffer)

  const cellCount = cols * rows
  const tileCount = Math.min(tiles.length, cellCount)
  for (let i = 0; i < tileCount; i += 1) {
    const tile = tiles[i]
    if (tile.width !== tileWidth || tile.height !== tileHeight) {
      throw new Error('CONTACT_SHEET_TILE_SIZE_MISMATCH')
    }
    if (tile.rgba.length !== tileWidth * tileHeight * 4) {
      throw new Error('CONTACT_SHEET_TILE_BUFFER_MISMATCH')
    }
    const col = i % cols
    const row = Math.floor(i / cols)
    const dstX = col * (tileWidth + gap)
    const dstY = row * (tileHeight + gap)
    blitTile(sheet, sheetWidth, dstX, dstY, tile)
  }

  return { width: sheetWidth, height: sheetHeight, rgba }
}

function blitTile(
  sheet: Uint8Array,
  sheetWidth: number,
  dstX: number,
  dstY: number,
  tile: ContactSheetTile,
): void {
  const source = new Uint8Array(
    tile.rgba.buffer,
    tile.rgba.byteOffset,
    tile.rgba.byteLength,
  )
  const rowBytes = tile.width * 4
  for (let y = 0; y < tile.height; y += 1) {
    const srcRowOffset = y * rowBytes
    sheet.set(
      source.subarray(srcRowOffset, srcRowOffset + rowBytes),
      ((dstY + y) * sheetWidth + dstX) * 4,
    )
  }
}
