# Changelog

All notable changes to `@lumaforge/lmfg-mcp` are documented here. The format
follows Keep a Changelog; versions follow semver.

## 0.2.0 - 2026-12-05

This release changes tool results 0.1.0 shipped, which a 0.x package releases
as a minor version. Requires `@lumaforge/lmfg-cli` 0.3.0 and
`@lumaforge/render-engine` 0.3.0.

### Breaking

- `lmfg_look_verify` returns the CLI's `results` array. Each comparison names
  its recorded report digest. The tool accepts an optional artifact format.

- The five `lmfg_look_*` tools replace `lmfg_lut_inspect`, `lmfg_lut_fetch`,
  `lmfg_lut_contract_infer` and `lmfg_lut_contract_validate`. Rendering tools
  now accept `lmfg.params.v2` with a stored look ID or a path and contract.

- Manifest tools require render manifest v2 and verify its look against
  the color-graph descriptor. Verification, show, replay, candidate export,
  image reads and export detail refuse v1 manifests. Render again to
  generate a v2 manifest.
- Requires Node.js 22.12.0 or newer.
- The sharp decoder used by `lmfg_export_detail` adds a FreeBSD WebAssembly
  build and deprecates its 32-bit Windows binaries. On platforms without a
  prebuilt decoder, install the WebAssembly package or build sharp from source.
  [sharp 0.35 release notes](https://sharp.pixelplumbing.com/changelog/v0.35.0/)
- Tools that read render manifests require color-graph descriptor version
  4 and refuse versions 2 and 3. Render the affected previews, candidates or
  exports again before using them with these tools.

### Added

- `lmfg_look_inspect` and `lmfg_look_ingest` accept `format: "recipe"` for
  `lumaforge.recipe.v1` documents.

- `lmfg_look_compile` and `lmfg_look_verify` expose LUMIX and Camera Raw Look XMP compilation and artifact verification through the CLI envelopes. `lmfg_look_compile` takes `target_options` (for example `{ "grid": 64 }`). The look inspection and ingestion tools accept LUMIX cubes and Camera Raw Look XMP profiles.

- `lmfg_render_export` takes `hdr` (`render export --hdr`): also write an
  ISO 21496-1 gain map to the HDR rendition.

## 0.1.0 - 2026-10-12

First release. Requires `@lumaforge/lmfg-cli` 0.2.0 and
`@lumaforge/render-engine` 0.2.0; the `workspace:*` dependency ranges publish
as those exact versions. Publish this package last, after
`@lumaforge/lmfg-cli` and every package that one requires (see its changelog).

### Added

- `lmfg-mcp`, a stdio MCP server. Every `lmfg` command is one tool that runs
  the CLI in-process and returns its envelope unchanged as structured
  content, `{ schema, ok, result | error, exit_code }`, so error codes, exit
  codes, fail-closed export rules, and manifests are exactly those of the
  CLI: the strict manifest reading, the `manifest verify` geometry check, the
  RAW error taxonomy, and the `cleanup_failures` diagnostics of
  `@lumaforge/lmfg-cli` 0.2.0 apply unchanged. Failures set `isError: true`.
  `--cwd` sets the directory relative paths and the default `.lmfg`
  workspace resolve against.
- `lmfg_image_read` (`lmfg.image.read.v1`, refusal code `image.refused`):
  the JPEG of one session preview, candidate, or contact sheet, with its
  SHA-256, source identity, dimensions, and the contact-sheet tile map.
- `lmfg_export_detail` (`lmfg.export.detail.v1`, refusal code
  `export_detail.refused`): a lossless 1:1 PNG region of an existing
  full-resolution export, written with a receipt under the session's
  `exports/details`.
- Both image tools read the workspace through the layout and record schemas
  `@lumaforge/lmfg-cli` exports and every manifest through the render-engine
  `parseRenderManifest`, so they accept only what the CLI accepts.
  `lmfg_export_detail` accepts a manifest's recorded output dimensions only
  when the render-engine `checkRecordedExportGeometry` finds them to be the
  frame the export delivers.
