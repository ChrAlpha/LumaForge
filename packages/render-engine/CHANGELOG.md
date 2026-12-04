# Changelog

All notable changes to `@lumaforge/render-engine` are documented here. The
format follows Keep a Changelog; versions follow semver. Release 0.1.0
predates this file.

## 0.3.0 - 2026-12-05

This release removes and changes public exports, which a 0.x package releases
as a minor version. Requires `@lumaforge/luma-color-runtime` 0.3.0,
`@lumaforge/luma-jpeg-runtime` 0.3.0 and `@lumaforge/luma-raw-runtime` 0.3.0
as peers.

### Breaking

- `sha256OfJpegWithMetadata` returns a `Promise<string>`: it digests the
  delivered bytes with WebCrypto where the platform has it, assembling them
  for the digest, which takes them whole (Node 26, a 24 MiB JPEG with its
  EXIF plan: 100 ms before, 28 ms after). The digest is unchanged.
- Render manifest v2 replaces `lut` with `look`. A rendered look carries
  `look_sha256` and its file or catalog source. `createRenderManifest` takes
  `lookSource` and the pre-render `descriptor` from `captureRenderGraph` in
  place of the executable `graph`. It derives the hash from that descriptor. Removed `LutIdentity`,
  `LutCatalogIdentity`, `LutLocalFileIdentity`, `LutColorContract`,
  `LutIdentityFailure` and `lutIdentityFromProfile`. The reader refuses v1
  manifests for verification, display, replay, and candidate export. Render
  again to produce a v2 manifest. Verification also rejects an unsupported
  look declaration, disagreement between the contract and graph steps, and
  incomplete source provenance, even when the hashes match.
- Preview takes a confirmed `Look | null`. `resolvePreviewColorPlan`
  returns the drawn look, effective intent, variant and graph. Both preview
  variants reject a malformed look with an `unsupported-pipeline` RangeError. Ingest
  reports contract failures. Removed `PreviewColorPlanReason`,
  `PREVIEW_COLOR_PLAN_REASONS`, the plan's selection and refusal fields,
  `PreviewHistogramPlan`, `PreviewColorExecutor` and the executor field.
- Descriptor v4 writes the effective `LookContract` to `lut_profile`.
  `describeLutProfile` takes a look contract. Its return type replaces
  `ColorGraphLutProfileDescriptor`.
  An unknown input range now records full in the encode step as well as
  the profile. This changes that graph's fingerprint with identical pixels.
  The v2 manifest identifies the look by its effective contract.
- Color-graph descriptor version 4 fingerprints the declared parameters,
  operator identifiers, literal constants and the look's declared operator.
  A table look's `lut3d` step records the table identity, whose digest
  covers its float32 values in little-endian order. A parametric look's step
  records its operator, operator version, size and parameters, not its
  baked table. Executors recompute exposure multipliers, color-balance
  gains, the contrast factor, gamut matrices and a parametric look's table.
  `parseRenderManifest` refuses descriptor versions 2 and 3.
- `runFullResolutionJpegExport` no longer takes `onCheckpoint`. No host
  persisted the per-strip checkpoint it reported; `onProgress` still reports
  each committed strip.
- `@lumaforge/render-engine/policy` drops what no host read or could use:
  the `'streaming'` output sink with `ExportRuntimeResources.streamingSinkAvailable`
  and `ExportRuntimeResourcesInput` (no host wires a streaming JPEG sink),
  `ExportPolicy.persistEveryNRows` (nothing persists export progress),
  `ExportIntent.previousUserInterrupted` (it never changed the policy),
  `InteractivePolicy.allowConcurrentDecodeAndLutParse`, and the
  `ExportOrchestrationCopy` type with its `'interrupted-source-needed'` copy;
  product copy is `PolicyProductCopy`. `deriveRuntimeResourceBudget` and
  `LARGE_EXPORT_MEGAPIXEL_THRESHOLD` are no longer exported, and
  `deriveInteractivePolicy` takes the source's bounded-HQ cap as
  `{ boundedHqMaxPixels }` instead of `{ previewGpuBudget }`.
- The package root entry `@lumaforge/render-engine` is removed, with the
  package `main` and `types` fields. Every name it exported is exported by a
  subpath: import manifest types, hashing, `createRenderManifest`,
  `projectManifestRenderParams`, the color-graph descriptor, `sha256Hex`,
  `createStreamingSha256` and `sourceContentIdFromBytes` from
  `@lumaforge/render-engine/manifest`; `normalizeExportConcurrency`,
  `normalizePreferredStripRows`, `processedWindowToRgb16Rows` and
  `ProcessedRgb16Rows` from `@lumaforge/render-engine/export`; and
  `CapabilityVector` from `@lumaforge/render-engine/policy`.
- Removed `TypedBufferPool`, `processedWindowToLinearProPhotoTile`,
  `LinearProPhotoTile`, `runOrderedConcurrent`, `planExportStrips`,
  `reduceStripRows`, `expandRectWithHalo`, `MAX_EXPORT_STRIP_ROWS` and
  `ExportStrip` from `@lumaforge/render-engine` and
  `@lumaforge/render-engine/export`, and `processedWindowToSourceWindow`,
  `preimageRect`, `createExportMetricCollector`, `formatExportMetricJsonl` and
  `nowMs` from `@lumaforge/render-engine/export`. They were internal steps of
  the full-resolution export, which no consumer called; export metrics still
  reach `onMetric` as `ExportPerfMetric` records.
- Removed `invertManifestRenderParams` and `ManifestRenderParamsIntent`
  from `@lumaforge/render-engine` and `@lumaforge/render-engine/manifest`. No
  production reader used them; a replaying reader maps a parsed manifest's
  `render_params` onto its own params schema (as `lmfg` does).
- Removed `candidateRender` and its `CandidateParams`, `CandidateResult`,
  `CandidateRenderOptions` and `CandidateRenderSource` types from
  `@lumaforge/render-engine/preview`. Render a candidate with
  `renderCpuPreviewFrame` and encode it with `encodePreviewFrameToJpeg`, as
  `lmfg` does for each one.
- `decideBoundedHqPreview` is no longer exported from
  `@lumaforge/render-engine/preview`; `createProgressivePreviewPlan` returns
  its decision as `boundedHq`.
- `RawRenderExposureSource` is no longer exported from
  `@lumaforge/render-engine` or `@lumaforge/render-engine/manifest`; import it
  from `@lumaforge/luma-color-runtime`, which defines it.
- `@lumaforge/render-engine/export` no longer re-exports `applyMatrix`,
  `invertMatrix`, `isMatrix3` and `Matrix3`; import them from
  `@lumaforge/render-engine/geometry`.
- `runProcessedWindowExportLifecycle` and its input type
  `ProcessedWindowExportLifecycleInput` are removed from
  `@lumaforge/render-engine/export`. No native RAW build ever bound the
  session's begin and end hooks, so the bracket cost two worker round trips
  per export and did nothing; call `runFullResolutionJpegExport` directly.

### Added

- `@lumaforge/render-engine/preview` reads and writes reference frames
  (`lumaforge.reference-frame.v1`): `encodeReferenceFrame`,
  `decodeReferenceFrame` (refusing `bad-magic`, `bad-header`,
  `unsupported-schema`, `bad-payload` and `frame-mismatch`),
  `referenceFrameSha256` and their types. A reference frame stores the
  decoded RGB samples losslessly with their RAW render exposure and the RAW
  they came from. The CPU preview worker loads one as its source:
  `CpuPreviewClient.loadReferenceFrame(bytes)` transfers the encoded frame,
  the worker decodes it, and the promise resolves with its header. It
  rejects with `reference-frame-refused` for bytes that are not a frame,
  `superseded` when a newer source or frame replaces it, and `disposed`.

- File look sources take the `recipe` format. `parseLookRecord` and
  `parseRenderManifest` require a recipe source and a `recipe-rbf` operator
  together; a recipe record also needs the `format-rule` contract source and
  no assumptions.

- Look identity records and the descriptor's `lut3d` step take the
  parametric `recipe-rbf` operator: `operator_version` 1, the grid `size`
  and the `control_points` its table is baked from, with no table digest,
  so the same parameters give the same `look_sha256` whatever the baked
  values. `lookIdentity`, `lookIdentityFromDescriptor`, `IdentifiedLook`,
  `parseLookRecord` and `parseRenderManifest` handle both operator forms.
  The readers refuse a recipe operator that carries a table digest and a
  table operator without one. A table look's `look_sha256` is unchanged.

- File look sources can record `lumix-cube` or `adobe-xmp`. Look records retain `authored_for: panasonic-photo-style` for confirmed rendered Photo Styles. Camera Raw profiles record `authored_for: adobe-camera-raw` and the LumaForge display base `linear-clip-srgb`.

- The manifest entry exports `LookRecord` and `parseLookRecord` for shareable
  `lumaforge.look.v1` records. The reader verifies the declared identity, source
  and contract assumptions without loading table bytes.

- `parseRenderManifest` accepts a color graph whose LUT outputs an HDR
  signal: the `EXPORT_HDR_LUT_STEP_KINDS` sequence, its
  `lut-hdr-output-to-srgb` step recording the `pq` or `hlg` transfer,
  range, role, intensity, reference white and nominal peak in cd/m², HLG
  system gamma, and the `bt2390-eetf-maxrgb` tone map. Descriptor version 4
  identifies the gamut through the LUT profile and omits the executor's matrix.
- `renderCpuPreviewFrame` takes an optional `hdrView` (`above-sdr` or
  `stop-down`) and draws that view of the gain-map export's HDR rendition
  instead of the SDR picture; the CPU preview worker's `render` request and
  `CpuPreviewClient.requestRender` carry it.
- ISO 21496-1 gain-map JPEGs, stored as the metadata-free primary followed by
  the gain map container (`createGainMapContainer`: the gain map with its
  ISO 21496-1 metadata and a BT.2020 linear ICC profile).
  `planJpegMetadataInjection`, `preserveJpegMetadata` and
  `preserveJpegMetadataBytes` take the stored `JpegGainMapLayout` and insert
  the primary's sRGB ICC profile, ISO 21496-1 version and MPF index after the
  EXIF segment, in the one block they already insert; with a layout the plan
  is never null, and a header it cannot place them in throws
  `JPEG_GAIN_MAP_LAYOUT_INVALID`. `assertGainMapJpeg`, the ranged
  `verifyGainMapJpeg`, and `assertDeliveredGainMapJpeg` (stored bytes and
  the plan, read in place) refuse delivered bytes whose index or segments a
  decoder would not find (`JPEG_GAIN_MAP_VERIFICATION_FAILED`).
- `runFullResolutionJpegExport` takes `hdrGainMap: { sink? }` to export an
  ISO 21496-1 gain-map JPEG: the SDR export's rows, unchanged, to the primary
  sink, and the gain map rows (`createHdrGainMapRowBandProcessor`, matted with
  the no-gain code under geometry) to a second writer at quality 0.98, the
  WASM encoder unless `sink` is given. A graph without an HDR rendition is
  refused before any read (`FULL_RES_EXPORT_HDR_UNSUPPORTED_LOOK`). The
  primary sink receives the gain map container as `close(trailer)`
  (`JpegRowSinkTrailer`), stores it after the primary, and reports
  `gainMap: { primaryByteLength }` on its result; a result without one is
  refused (`FULL_RES_EXPORT_GAIN_MAP_SINK_UNSUPPORTED`).
  `createWasmJpegRowSink`, `createBlobOutputResult` and
  `createBytesOutputResult` carry the layout, and `applyGeometryMatte` takes
  the `matte` samples to paint.
- `OutputIdentity.hdr_gain_map` (`OutputHdrGainMapIdentity`): an export
  manifest records the HDR rendition its gain map adds (ISO 21496-1,
  BT.2020, reference white and nominal peak in cd/m², gain map quality).
  `createRenderManifest` writes `OUTPUT_HDR_GAIN_MAP` when
  `output.hdrGainMap` is set, and `parseRenderManifest` accepts the section
  only on an export manifest and only with exactly those values. The
  manifest version stays 1; `output.color_space` stays the primary's `srgb`.

- `createExportStripPreparer` prepares the strips of an export attempt from
  an `ExportStripPlan` (source frame, graph, planned geometry, gain map,
  strip height), as `runFullResolutionJpegExport` does on its own thread.
  The plan is plain data, so a worker thread with a RAW session of its own
  can prepare strips from it. `runFullResolutionJpegExport` takes
  `stripPreparers` (`count` and `create`) in place of `readProcessedWindow`
  to prepare `count` strips at once on such preparers, and writes the same
  bytes. `PreparedExportStrip`, `ExportStripPreparer` and
  `ExportStripPreparers` are exported with it.

### Changed

- `createStreamingSha256` and `sha256Hex` hash about three times faster: the
  compression runs on 32-bit integer words over whole blocks at a time and
  allocates nothing per block (Node 24, a 64 MiB buffer fed in 64 KiB chunks:
  73 MB/s before, about 250 MB/s after). Digests are unchanged.
- `resampleGeometryTile` resamples about twice as fast with the same
  samples: each blend rounds without the data-dependent branch `Math.round`
  compiles to, and the inverse's column and row terms are formed once per
  tile instead of per pixel (Node 26, a 24 MP frame turned 3 degrees with
  keystone: 1.34 s before, 0.63 s after; that geometried export 1.24 times
  faster end to end).
- `encodeReferenceFrame` and `decodeReferenceFrame` run about twice as fast
  with the same bytes and samples: the predictor walks rows instead of
  dividing per sample, and the frame digest is WebCrypto's where the
  platform has it (Node 26, a 1000x600 frame: decode 48 ms before, 24 ms
  after).
- `lookIdentity`, and so `describeColorGraph`, `captureRenderGraph` and
  `IdentifiedLook`, digests a table look's samples straight from the
  table's own bytes on a little-endian host instead of re-encoding each
  float32 first. The digest is unchanged (Node 26, a 65³ table: 20.1 ms
  before, 13.3 ms after; 33³: 2.9 ms before, 1.8 ms after).
- `composeContactSheet` fills its background a word at a time and copies
  each tile row in one move (a 4x3 sheet of 512x341 tiles: 12 ms before,
  2.5 ms after), and `renderCpuPreviewFrame` writes each RGBA pixel as one
  word. Their pixels are unchanged.
- `runFullResolutionJpegExport` writes each chunk's gain map rows beside its
  primary rows, the gain map's first, and waits for both, so a gain map sink
  that encodes on another thread works while the primary encodes: the
  browser's WASM sinks each encode on a worker of their own, and `lmfg`
  encodes its gain map on a worker thread. Both writes settle before a
  failure aborts the writers. The bytes are unchanged (Node 26, 16
  threads, a 12 MP `lmfg render export --hdr`: export 0.98 s before, 0.85 s
  after).

## 0.2.0 - 2026-10-12

This release removes and changes public exports, which a 0.x package releases
as a minor version.

Requires `@lumaforge/luma-color-runtime` 0.2.1, `@lumaforge/luma-jpeg-runtime`
0.2.0 and `@lumaforge/luma-raw-runtime` 0.2.0 as peers; the `workspace:*` peer
ranges publish as those exact versions. Publish order:
`@lumaforge/luma-native-artifacts` 0.0.5, then `@lumaforge/luma-color-runtime`
0.2.1, `@lumaforge/luma-jpeg-runtime` 0.2.0 and `@lumaforge/luma-raw-runtime`
0.2.0, then `@lumaforge/render-engine` 0.2.0, then `@lumaforge/lmfg-cli`
0.2.0, then `@lumaforge/lmfg-mcp` 0.1.0.

### Breaking

- Removed `LumaRenderContext` and the types it was built from:
  `CheckpointStore`, `ManifestStore`, `OutputSink`, `OutputSinkHandle`,
  `OutputSinkMeta`, `OutputSinkResult`, `ProfileCache`, `ProfileFetcher`,
  `ProfileFetchOptions` and `RenderEvent` (root entry). No engine function
  accepted the context; pass explicit inputs instead:
  `runFullResolutionJpegExport` takes `capability`, `jpegSink` (a
  `JpegRowSink`, e.g. `createWasmJpegRowSink`), `signal` and `onProgress`,
  and the policy functions take a `CapabilityVector`. Export sinks return
  `ExportOutputResult` from `@lumaforge/render-engine/export`.
- Removed `ExportCheckpointManifest` and the types it was built from:
  `ExportInProgress`, `JpegResumeState`, `OutputIntent`, `ResumeFingerprint`
  and `SourceReacquisitionMode` (root and `./manifest` entries). No engine
  function read or wrote the export journal; an interrupted export reruns
  from the start. `RenderIdentity` stays as the identity block of
  `RenderManifest`.
- Removed `RenderBudget`, `ExportFidelity` and `NODE_DEFAULT_CAPABILITY` from
  `@lumaforge/render-engine` and `@lumaforge/render-engine/policy`. No engine
  function took any of them. Use `PerformancePreference` instead of
  `ExportFidelity`; it accepts the same values (`'safe'`, `'balanced'`,
  `'max'`), and `normalizeExportConcurrency` now declares its second
  parameter as `PerformancePreference` with unchanged results. The engine has
  no default capability vector: pass a `CapabilityVector` that describes the
  actual host to `deriveExportPolicy`, `deriveInteractivePolicy` and
  `deriveRuntimeResourceBudget`. Export concurrency and row slicing still
  come from `deriveExportPolicy`, and `candidateRender` still takes its own
  `maxConcurrent`.
- Removed `sourceContentIdFromFile` from `@lumaforge/render-engine` and
  `@lumaforge/render-engine/manifest`. It read the whole Blob into memory
  before hashing. Call `sourceContentIdFromBytes` when the bytes are already
  in memory, or feed a Blob's chunks to `createStreamingSha256`. Never derive
  source identity from `{name, size, lastModified}`; a manifest's
  `source_raw.sha256` is still the SHA-256 of the full source file.
- Removed `createNodeJpegRowSink` and its `BytesJpegRuntime` and
  `BytesJpegEncoder` types from `@lumaforge/render-engine/export`. Nothing
  replaces this in-memory whole-output sink: implement `JpegRowSink` over a
  streaming encoder, or omit `jpegSink` so `runFullResolutionJpegExport` uses
  `createWasmJpegRowSink`.
- Removed `readVerifiedManifestRenderParams` and its types
  `VerifiedManifestRenderParamsFailure` and
  `VerifiedManifestRenderParamsResult` from `@lumaforge/render-engine` and
  `@lumaforge/render-engine/manifest`. It checked only `manifest_sha256` and
  that `render_params` was an object, so a correctly sealed manifest with
  malformed params or sections was accepted. Pass an untrusted manifest
  through `parseRenderManifest` (`@lumaforge/render-engine/manifest`) instead.
  On `{ ok: true, manifest }`, call
  `invertManifestRenderParams(parsed.manifest.render_params)` for the intent
  the old `{ ok: true, intent }` carried; `invertManifestRenderParams` is a
  typed projection and validates nothing on its own. On `{ ok: false }`,
  handle `issues` (each with its field path) where the old result had a
  single `reason` (`'manifest-sha256-mismatch'` or
  `'render-params-missing'`). These three exports were added after the
  published 0.1.0 and retired before this release, so no published version
  had them; the entry is for code built against the repository's package
  entries in that window.
- `RenderParams` (root and `./manifest` entries) records every executable
  field: `tone_curve`, `color_balance`, `saturation`, `intensity`,
  `raw_render_exposure_ev` and `raw_render_exposure_source` are required, and
  so is every field of `ToneCurveParams`, `ColorBalanceParams` (`temperature`,
  `tint`) and `SaturationParams`. `ColorBalanceParams.temp_k` is removed; no
  writer recorded it. Code that builds `render_params` by hand must pass
  complete sections; `projectManifestRenderParams` writes them.
  `invertManifestRenderParams` reads every field as recorded and no longer
  fills a missing section, strength or exposure; only an omitted
  `selective_color` reads as neutral.
- `LutColorContract.range` (the manifest LUT identity) can be `'unknown'`,
  which the browser app records for a range the user left unspecified;
  readers treat it as unverified. Code that switches exhaustively over
  `'full' | 'legal'` needs a case for it.
- `resolvePreviewColorPlan` (`@lumaforge/render-engine/preview`) takes a
  complete `ColorGraphIntent`: an `intent` without `selectiveColor` no longer
  type-checks, and the plan no longer reads missing HSL as neutral bands.
  Pass partial input through `normalizeColorGraphIntent` from
  `@lumaforge/luma-color-runtime` first. The function was added after the
  published 0.1.0 with an HSL-optional intent, so no published version had
  that signature; the entry is for code built against the repository's
  package entries in that window.
- The preview GPU policy types are named after the WebGPU executor: in
  `PreviewGpuCapabilitySnapshot`, `webgl2` is now `webgpu` and
  `maxRenderbufferSize` is removed; in `PreviewGpuBudget`, `dualWebglAllowed`
  is now `dualGpuAllowed`. There is no WebGL preview tier.

### Added

- `assessProcessedExport` in `@lumaforge/render-engine/export`: a pure check
  of whether a probed `LumaRawExportCapability` can feed the processed-window
  export, returning every typed `ProcessedExportRefusal` (unsupported source,
  invalid dimensions, wrong strategy, no processed windows, missing color
  facts, non-linear-ProPhoto working space, white balance or camera matrix
  not applied by the runtime). `runFullResolutionJpegExport` uses it as its
  source gate, which now also refuses non-positive or non-integer dimensions
  and missing window or color facts with `FULL_RES_EXPORT_UNSUPPORTED_SOURCE`
  before any window read. `lmfg` export applies it before the export begins.
- `runProcessedWindowExportLifecycle` in `@lumaforge/render-engine/export`:
  brackets one processed-window export with the session's optional
  `beginProcessedWindowExport`/`endProcessedWindowExport` hooks. End runs only
  after a successful begin and without the stage signal; an end failure
  rejects an otherwise successful export but never replaces the export's own
  failure. The `/raw` export worker and `lmfg` export both use it.
- Full-resolution export geometry in `@lumaforge/render-engine/export`:
  `runFullResolutionJpegExport` takes an optional `geometry`
  (`ExportGeometry`), planned and resampled at full resolution before the
  color graph, with the matte painted in output space afterwards; a geometry
  the planner refuses fails the export closed. The planner and executor are
  exported as `planExportGeometry`, `planGeometryTiles`, `preimageRect`,
  `resampleGeometryTile`, `applyGeometryMatte`,
  `processedWindowToSourceWindow`, `EXPORT_GEOMETRY_MATTE`,
  `INVALID_EXPORT_GEOMETRY` and their types (`PlannedExportGeometry`,
  `GeometryTile`, `GeometrySourceWindow`, `GeometryResampleTarget`).
  Manifests record an applied geometry as `RenderParams.geometry`
  (`GeometryParams`).
- `@lumaforge/render-engine/geometry` subpath: the pure 3x3 projective
  kernel the export geometry stage runs (`applyMatrix`, `invertMatrix`,
  `isMatrix3`, `Matrix3`, `Point`). It re-exports the same functions as
  `@lumaforge/render-engine/export` and imports no RAW, JPEG or color runtime
  and no browser object, so loading it initializes no renderer. The export
  subpath keeps its matrix exports.
- Manifest construction in `@lumaforge/render-engine` and
  `@lumaforge/render-engine/manifest`, shared by `lmfg` and the browser app:
  `createRenderManifest` (`CreateRenderManifestInput`), the versioned
  color-graph descriptor (`describeColorGraph`, `fingerprintColorGraph`,
  `colorGraphIdentity`, `COLOR_GRAPH_DESCRIPTOR_VERSION`,
  `ColorGraphDescriptor`, `ColorGraphLutProfileDescriptor`) and LUT identity
  (`describeLutProfile`, `lutIdentityFromProfile`, `LutIdentityFailure`).
  `RenderParams` gains an optional `selective_color`
  (`SelectiveColorBandShift` per band) and `PolicyChoice` an optional
  `max_pixels`, the decode budget of a preview or candidate render.
- `resolvePreviewColorPlan` in `@lumaforge/render-engine/preview`: what a
  preview executor (`'webgpu'` or `'cpu'`) draws for the selected look. Its
  `intent` is a complete `ColorGraphIntent`, HSL included; an intent without
  `selectiveColor` does not type-check. It reports the selection and the
  drawn look separately, with a typed reason when they differ, and the TS
  graph that reproduces the draw. A custom LUT draws only when export would
  run it; otherwise the look is dropped and the user adjustments and RAW
  render exposure stay. WebGPU keeps a builtin preset, for which no TS graph
  or histogram stands in; the CPU draws the adjusted graph without it. Export
  is unchanged and still refuses both.
- Manifest render parameter projection in `@lumaforge/render-engine` and
  `@lumaforge/render-engine/manifest`. `projectManifestRenderParams` records
  user color intent the way the color graph reads it (non-finite values
  neutral, values clamped), the look strength, the RAW render exposure and an
  applied geometry. It records selective color as all eight bands and omits
  it when it shifts nothing; a writer that switches to it from sealing an
  explicit all-neutral record gets a different `manifest_sha256` for the
  same render. `invertManifestRenderParams` reads `render_params` back; it
  validates nothing, so a manifest read from outside goes through
  `parseRenderManifest` first. New types: `ManifestRenderParamsInput`,
  `ManifestRenderParamsIntent` and `RecordedRawRenderExposure`.
- `parseRenderManifest` in `@lumaforge/render-engine/manifest`: verifies
  `manifest_sha256` over the complete parsed object, unknown fields
  included, then checks the `RenderManifest` v1 structure without coercing
  anything: discriminants, lowercase hex SHA-256 fields, finite numbers
  (strings and `null` are refused), positive integer dimensions, policy row
  slice, concurrency and decode budget, JPEG quality as an integer
  percentage, the environment and native variant, LUT and calibration
  identities, and an invertible geometry matrix. Everything a replay executes
  must be recorded the way the current writers record it: a color-graph
  descriptor of `COLOR_GRAPH_DESCRIPTOR_VERSION` (2) with the plain or LUT
  export step sequence, each step holding exactly its recorded fields, and a
  fingerprint that hashes it; complete `tone_curve`, `color_balance` and
  `saturation` sections; `intensity`; and `raw_render_exposure_ev` with its
  source. `selective_color` is omitted or all eight bands with all three
  axes. A record an earlier writer sealed without one of these, including
  every manifest `lmfg` 0.1.0 wrote (descriptor version 1), is refused, not
  completed. Unknown fields outside the executable sections are left alone.
  It returns the input object typed, or every issue with its field path.
  User color value ranges are left to the reader's own params schema. New
  types: `ParseRenderManifestResult` and `RenderManifestIssue`.
- `checkRecordedExportGeometry` in `@lumaforge/render-engine/manifest`:
  whether a structurally valid manifest records an export the engine can
  produce. The recorded geometry must plan from the recorded source frame to
  its recorded output, and the recorded output must be that frame (the
  source frame when there is no geometry); a preview or candidate that
  records a geometry is refused. It returns a typed `RecordedGeometryRefusal`
  (`RecordedGeometryCheck`, `RecordedExportFrame`, `RecordedDimensions`).
  `lmfg render replay`, `lmfg manifest verify` and `lmfg-mcp`'s export detail
  tool use it.
- Export output results in `@lumaforge/render-engine/export` can carry the
  SHA-256 of the delivered bytes. `BlobOutputResult`, `BytesOutputResult`
  and `FileBackedOutputResult` gain an optional `sha256`, and
  `FileBackedOutputResult` gains an optional `deliveryMetadata`: the JPEG
  metadata delivery must inject so the recorded hash stays true.
  `createBlobOutputResult` accepts an optional `sha256`. New
  `materializeOutputBlob` returns the delivered Blob for any output kind,
  opening a file-backed output at handoff without cleaning it up. Existing
  fields and constructors are unchanged. `planJpegMetadataInjection`,
  `sha256OfJpegWithMetadata` and `JPEG_HEADER_SCAN_BYTES` compute the
  delivered bytes' SHA-256 from the JPEG's leading segments without a second
  copy of the file.
- `BOUNDED_HQ_PREVIEW_LOW_MEMORY_MAX_PIXELS` (8 000 000) in
  `@lumaforge/render-engine/preview`, beside `QUICK_PREVIEW_MAX_PIXELS` and
  `BOUNDED_HQ_PREVIEW_MAX_PIXELS`. The engine owns these caps; the browser
  app imports them instead of defining its own.

### Changed

- `PreviewJpegEncoder.abort` may return `Promise<void>`, as the Node JPEG
  encoder of `@lumaforge/luma-jpeg-runtime` 0.2.0 does.
  `encodePreviewFrameToJpeg` awaits it and still rejects with the original
  failure.
- `CpuPreviewClient.onFrame` passes the request a frame answers as a second
  argument: the render that was in flight, not one still queued behind it.
  Existing one-argument handlers keep working.

### Fixed

- `computeManifestSha256` and `verifyManifestSha256` hash an own top-level
  `__proto__` field, as `JSON.parse` creates for a `"__proto__"` key, like
  any other field. Before, the copy that drops `manifest_sha256` turned it
  into a prototype, so the hash skipped it and a `__proto__` added after
  sealing still verified. Hashes of manifests without that key are
  unchanged.
