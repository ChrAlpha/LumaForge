# AGENTS.md

Guidance for AI/code agents working in this repository. This file is the
current project map after multiple RAW workflow, UI, runtime, planning, and
verification refactors. Keep changes aligned with this app, not generic Vite or
image-editor assumptions.

## Non-Negotiables

- Use `pnpm` only.
- Do not read, write, or commit `.env` files, secrets, credentials, or private
  tokens.
- Do not edit generated files such as `src/generated-routes.ts`. Change routes
  by adding or renaming files under `src/pages/`.
- Use the `~/` alias for imports from `src`.
- Stay inside the shared app runtime patterns: do not recreate the Jotai
  store, router plumbing, or provider stack outside the existing
  providers.
- Do not use `window.location` or other ad hoc navigation paths when existing
  router utilities cover the case.
- For animation, use `m` from `motion/react` inside the existing `LazyMotion`
  setup in `src/providers/root-providers.tsx`. Prefer presets in
  `src/lib/spring.ts`.
- Do not describe or reintroduce the RAW runtime as `libraw-wasm`. The current
  runtime boundary is `@lumaforge/luma-raw-runtime`.
- The web app runs locally in the browser without accounts, required cloud
  uploads, local daemons, or native helper apps. Photo catalogs, batch
  workflows, and broad desktop-editor panels require an explicit owner request.
- Keep commits prompt, focused, and minimal. Do not add AI co-authorship
  metadata.

## Product Boundary

- LumaForge's product direction is to be the reference implementation and
  compiler for photographic looks. In this model, a look declares its input
  color domain, SDR output, and HDR rendition when the contract supports one.
  It has an identity hash, provenance, and reference renders.
- This product direction defines four verbs for the browser-local web app,
  `lmfg`, and `lmfg-mcp`.
  **Ingest** resolves source material into a look with a confirmed contract.
  **Apply** renders a RAW through scene-linear color and the look to a
  full-resolution SDR or HDR gain-map JPEG, recorded in a hashed manifest.
  Apply fails closed when the runtime cannot reproduce the declared pipeline.
  **Compile** emits camera and editor artifacts with fidelity measured against
  the reference render. Each target labels or refuses output according to its
  fidelity thresholds. **Verify** checks a render or compiled artifact against
  the reference.
- The shipping web workflow opens a single RAW, previews and compares edits
  with an optional catalog or local LUT, and exports a JPEG. Preview may use
  embedded, quick, or bounded HQ frames, with WebGPU or CPU rendering. An HQ
  preview JPEG is a fallback. The full-resolution export is authoritative.
- The CLI and MCP inspect, ingest, fetch, show, list, compile and verify photographic looks,
  render previews and exports, replay recorded renders, and show or verify
  manifests. `lmfg manifest verify` checks the manifest hash, its v2 structure, the look hash and agreement between its contract and the descriptor v4 steps,
  and whether the recorded geometry and output dimensions can be exported.
  The look compiler emits SDR LUMIX cubes and Camera Raw Look XMP profiles and verifies their fidelity headlessly on its versioned test set.
- A full-resolution JPEG may also carry an ISO 21496-1 HDR gain map
  (BT.2020 primaries, 203-nit reference white, 1000-nit nominal peak). Its
  primary is the plain SDR export byte for byte once its APP2 segments go.
  Only a look without a LUT, with a scene-creative LUT whose output is a
  scene-referred log encoding, or with a LUT whose output is HDR (PQ or HLG)
  has the HDR rendition the map stores; a LUT that outputs an SDR display
  signal has none. A log output with another role has its own refusal.
  Eligibility applies only to full-resolution HDR export. An HDR output's SDR
  picture is its BT.2100 display light through the BT.2390 EETF on maxRGB onto
  SDR white. Look strength mixes both renditions with the edited scene in
  linear light.
- Color and LUT work is contract work. Preserve input gamut, transfer/log curve,
  LUT intent, scene-referred working assumptions, and output handling.
- The editing controls are a bounded set the export path reproduces: tone,
  temperature/tint and saturation/vibrance, eight HSL bands, and Transform.
  Transform is in scope as upright modes plus manual vertical/horizontal
  perspective, rotate, aspect, scale, and offset, with constrained crop (on by
  default). Lens correction is out of scope.

## Current Architecture

- `src/pages/(main)/raw.tsx` is the `/raw` route entry. Route files drive
  `src/generated-routes.ts`; never edit the generated file directly.
- `src/pages/(main)/index.sync.tsx` is the thin `/` route entry. The landing
  itself lives in `src/modules/landing`: `LandingPage`, section components,
  the `PhotoCompare` slider and its sweep hook,
  `src/modules/landing/content.ts` (typed key lists, the real
  supported-format count, and the landing look's facts), module CSS, and
  colocated tests. The landing look is a recipe that
  `scripts/landing/derive-landing-renders.mjs` (`pnpm landing:derive`)
  renders on the reference frame and compiles into
  `src/modules/landing/assets`; the CI `cli` job derives them again
  (`pnpm landing:check`), so a change that moves a render, an identity or
  a compile statistic re-derives them.
- `src/providers/root-providers.tsx` owns `LazyMotion`, Jotai, i18n, error
  boundary, viewport width, settings sync, and toasts. Preserve provider order
  unless a concrete bug requires changing it.
- `src/modules/raw-processor/RawProcessorView.tsx` is a thin composition layer.
  Keep orchestration in hooks/controllers and domain logic in services.
- `src/modules/raw-processor/hooks/useRawProcessorViewController.ts` bridges
  route/runtime state, hidden file pickers, runtime readiness, reset
  confirmation, CPU preview state, and workflow actions for the view.
- `src/modules/raw-processor/hooks/useRawWorkflow.ts` and
  `src/modules/raw-processor/hooks/stages/` are the workflow state machine
  boundary. Stage hooks are grouped by `ingest`, `preview`, `look`, `compare`,
  and `export`. Transform is not a stage folder: the session owns its intent
  and accepted answers through the pure transitions in
  `src/modules/raw-processor/services/transform/transform-state.ts`;
  `src/modules/raw-processor/hooks/useRawPreviewTransform.ts` applies them
  and moves the geometry that export reproduces only with them, and
  `src/modules/raw-processor/hooks/useRawTransformFeature.ts` keeps the
  preview frame, the worker, and the overlay.
- The `/raw` mount owns the session it publishes.
  `src/modules/raw-processor/hooks/stages/ingest/useRawProcessorLifecycle.ts`
  ends that session on a real route departure, while a StrictMode effect
  replay keeps it, and the workflow's RAW runtime host goes with the mount.
  `src/modules/raw-processor/services/workflow/raw-workflow-resources.ts`
  releases what a source holds on reset, replacement, and unmount by calling
  each resource's own owner; there is no single lifecycle controller.
  `docs/PERFORMANCE_RESOURCE_MANAGEMENT.md` ("Source Session Lifetime") holds
  the order and keeps released preview pixels, route departure, the source's
  exposure pin, and export result currency apart.
- `src/modules/raw-processor/services/` contains scriptable domain behavior:
  `ingest`, `preview`, `look`, `compare`, `export`, `transform` (the pure
  Transform session transitions), `workflow` (source teardown), and `surface`
  (which actions a tool surface may run, and why not). Prefer adding tested
  logic here before growing React components.
- `src/modules/raw-processor/model/` defines session/workflow/export result
  shapes. Keep model changes small and contract-like.
- `src/modules/raw-processor/state/` contains Jotai atoms for workflow and tool
  state. Prefer these over introducing a second state model.
  `src/modules/raw-processor/state/session.atoms.ts` holds the current image
  session on the production store the root providers mount;
  `src/modules/raw-processor/state/workflow.atoms.ts` stores the color intent
  and the active look, holds no view state, and exports `rawWorkflowStore`,
  the store accessors the workflow's commands and services read and write
  through;
  `src/modules/raw-processor/state/preview-view.atoms.ts` holds only the view
  of the reference render shown before a source loads.
  `src/modules/raw-processor/state/export-options.atoms.ts` holds the HDR
  gain map option, an export option rather than color intent, and
  `src/modules/raw-processor/state/hdr-preview.atoms.ts` the HDR preview view,
  view state that only the preview executors draw. Load, restore, export, and
  delivery read the session, the color intent, and the active look from the
  store when they run, not from the last render, and fence on that read
  before they write. The stored intent is the one the photo renders and
  exports with; its `intensity` is the active look's strength, the default
  while there is none.
- The active look (`src/modules/raw-processor/model/active-look.ts`) belongs
  to the `/raw` page, not to a photo: a new RAW, a reset and a return to
  `/raw` keep it. It is a look the browser library keeps or a candidate
  under trial, resolved, refused under a complete contract, or waiting for
  one. `src/modules/raw-processor/services/look/orchestrate-look-load.ts`
  loads it: a look file whose contract resolves goes into the library
  (`.cube`, Camera Raw `.xmp`, `.json` recipe), while a file that waits for
  a contract, an online entry (a direct `.cube` URL under the contract an
  earlier build stored for its bytes) and every contract choice are trials
  that write nothing. Keep stores the active look: a candidate is added, a
  library look under another contract replaces the one it was opened as,
  and Keep never writes over or merges into another record: when the
  library keeps the look under a record the page does not stand for,
  nothing changes and the page stays as it was (a file bringing such a
  look stays a candidate). A
  look is kept when its `libraryId` is its record's `look_sha256` and the
  library holds it from the page's own source (`keptSource`): a renamed
  recipe keeps its look and stands changed until Keep puts its bytes in
  that look's place. A
  library look opens with its source bytes; removing it leaves the page a
  candidate, and the page follows the library's listing, so a look another
  tab removed is a candidate too. Loads, choices, Keep and Clear share one
  request sequence, so only the newest lands on the page; Keep is the
  user's write and stores even when a newer request lands first, and it is
  offered only while the library is open. A look from another source
  starts at the default strength; a contract choice keeps it. A recipe the
  page authors (`src/modules/raw-processor/services/look/recipe-draft.ts`)
  is a trial too: a fresh one starts at full strength, and an edit keeps
  the strength and the library look Keep replaces; the desktop look card
  edits it (`src/modules/raw-processor/components/tools/look/RecipeSection.tsx`)
  and the phone's Look deck in a view of its own
  (`src/modules/raw-processor/components/mobile/MobileRecipeView.tsx`), both
  over `src/modules/raw-processor/hooks/useRecipeEditor.ts`, the pick control
  and reason in `src/modules/raw-processor/hooks/useRecipePick.ts` and the
  target rows in `src/modules/raw-processor/services/look/recipe-target-rows.ts`; the look
  stage runs the edits and Keep one at a time, each in the request order
  from when the user made it, so an edit drops once another look request
  comes after it and not before
  (`src/modules/raw-processor/services/look/recipe-edit-queue.ts`): Keep
  waits while an edit resolves (`src/modules/raw-processor/state/look-settling.atoms.ts`),
  and an edit made while Keep stores waits for it. The editor follows the
  page's trial request, so Keep marking it kept leaves the draft as it is
  and New recipe is another recipe even with an equal document. A pick
  (`src/modules/raw-processor/state/recipe-pick.atoms.ts`, answered by
  `src/modules/raw-processor/components/RecipePickLayer.tsx` on the stage of
  either surface, where it takes the photo's gestures while it waits)
  reads what the look receives at a point of the main thread's decoded
  frame (`src/modules/raw-processor/services/look/sample-look-input.ts`).
  Nothing lands
  while an export runs or holds the preview, and the look controls of both
  surfaces are disabled then. The page draws and exports its own
  `IdentifiedLook` copy, made once as the look lands
  (`src/modules/raw-processor/services/look/active-look.ts`).
- Before a RAW opens, the stage on both surfaces shows the active look's
  reference render
  (`src/modules/raw-processor/components/ReferenceRenderStage.tsx`): the
  bundled reference frame
  (`src/modules/raw-processor/assets/reference-frame.bin`) without the look,
  split against it with the look at the stored strength over neutral edits
  where the surface's availability offers a split.
  `src/modules/raw-processor/components/ReferenceRenderContext.tsx` is its
  one owner: the `/raw` view holds it while no RAW is open and publishes its
  state to the stage, the phone's layout (the frame's aspect) and the look
  pages (whether the scene is there).
  `src/modules/raw-processor/hooks/useReferenceRender.ts` hands the fetched
  bytes to a CPU preview worker of its own, which decodes the frame
  (`loadReferenceFrame`) and renders both with the authoritative TS
  executor; the page's main thread decodes nothing. The frame is the quick
  decode of the locked `reference-frame` RAW fixture at 600k pixels with the
  exposure `lmfg` resolves for it, so
  `lmfg render preview --max-pixels 600000` of that fixture renders the same
  picture (`pnpm reference-frame:check` holds lmfg's JPEG to the frame's
  render, and `tests/browser/raw-look-parity.spec.ts` holds the page's
  canvases to it); `scripts/reference-frame/derive-reference-frame.mjs`
  derives it (`pnpm reference-frame:derive`).
- `src/modules/raw-processor/components/RawWorkflowToolProvider.tsx` is the
  bridge from workflow state/actions to tool surfaces. Surfaces read the
  adjustments, the workflow stage, and its progress as store slices from
  `src/modules/raw-processor/hooks/useRawToolState.ts`, the commands from
  `useRawToolCommands`, and availability, export decisions, and file facts
  from the context in
  `src/modules/raw-processor/components/RawWorkflowContext.tsx`, where the
  preview histogram and the preview stats, which move with every render,
  each have a context of their own naming the store atom their readers
  subscribe to. A value is read where it is shown, so a scrub step or a new
  render timing renders the control that names it, not the surface around
  it. Commands keep their identity and decide when they
  are called; a surface reads availability to disable a control, never to
  choose which command to hold.
- `src/modules/raw-processor/components/RawToolSurface.tsx` switches desktop vs
  mobile surfaces by viewport. Respect that split.
- `src/modules/raw-processor/components/tools/` is the desktop command rail:
  the look page (`src/modules/raw-processor/components/tools/look/LookPage.tsx`:
  the active look, where it stands against the library, its source,
  identity, contract and renditions, Keep, Export, Remove and Clear; the
  look card adds the strength row and the Compile and Verify sections,
  `src/modules/raw-processor/components/shared/LookCompileSection.tsx` and
  `src/modules/raw-processor/components/shared/LookVerifySection.tsx`,
  which the phone's look page shows too), Adjust
  (Tone, Color, and HSL sections), Transform, Compare, Export, File Facts,
  the contract status, contract browser and catalog source controls under
  `src/modules/raw-processor/components/tools/lut/`, and the rail's tool
  chrome. The look library
  (`src/modules/raw-processor/components/tools/library/LookLibrary.tsx`:
  the kept looks, the candidate, adding a look file, the catalogs) is a
  column beside the stage at 1200 CSS px and wider
  (`src/modules/raw-processor/components/DesktopLookLibraryColumn.tsx`) and
  the rail's first card below that.
- `src/modules/raw-processor/components/shared/` holds what both surfaces
  render: the histogram, slider ticks and tracks, the segmented control paint
  (`src/modules/raw-processor/components/shared/segmented-chrome.ts`), and
  the LUT option buttons, issue copy, and source warnings under
  `src/modules/raw-processor/components/shared/lut/`. The desktop rail and the
  mobile shell never import each other (`plugins/eslint-import-boundaries.mjs`
  refuses it); they share through services, hooks, or this folder.
- `src/modules/raw-processor/components/mobile/` is the mobile photo-first
  shell: a topbar with the Export action (Open RAW before a photo) and a More
  menu of real actions, a dock of tools over a deck (Look's deck alone
  before a photo, over the reference scene), the compare lens on the photo
  or the scene, and the Looks
  sheet (`src/modules/raw-processor/components/mobile/MobileLooksSheet.tsx`:
  the user's looks and the catalogs, and the active look's page, opened from
  its strip tile). `DESIGN.md` "Mobile Shell: Tools, Lens, Action" is its
  spec. The look page facts both surfaces show come from
  `src/modules/raw-processor/services/look/look-page-facts.ts`. The
  histogram runs only while More turns it on, and never in the CPU preview
  or over an applied Transform;
  `src/modules/raw-processor/components/mobile/mobile-stage-layout.ts` fits
  the photo first and sizes the deck from what is left.
- `src/modules/raw-processor/raw-lab.css`,
  `src/modules/raw-processor/raw-lab.surface.css`, and
  `src/modules/raw-processor/raw-lab.effects.css` hold `/raw` surface and
  effect CSS that cannot reasonably live as Tailwind utilities.
- `src/lib/webgpu` is the only GPU preview executor (WGSL). It applies the
  user's adjustments and samples the LUT that the shared preview color plan
  accepts. `src/lib/webgpu/raw-processing-pipeline.ts` is the app facade.
  `src/lib/webgpu/contract.ts` holds renderer-neutral types. If WebGPU is
  unavailable or fails, the CPU preview worker takes over.
  Do not reintroduce WebGL or GLSL.
- `src/lib/preview` holds the preview backend probe
  (`src/lib/preview/gpu-backend.ts`: WebGPU or CPU, and why), the preview
  capability decision (`src/lib/preview/raw-preview-capability.ts`), the
  renderer-neutral view contract (`src/lib/preview/preview-view.ts`), whether
  the screen reports high dynamic range (`src/lib/preview/hdr-display.ts`),
  and the decoded frame descriptor (`src/lib/preview/preview-frame.ts`, see
  Canonical Owners). The CPU preview worker is not here: it lives in
  `packages/render-engine/src/preview/worker-bridge`, and
  `src/modules/raw-processor/hooks/useCpuPreview.ts` drives it.
- `src/modules/raw-processor/hooks/preview/` holds the WebGPU preview stage's
  mechanics.
  `src/modules/raw-processor/hooks/preview/usePreviewPipelineLifecycle.ts` is
  the one owner of each preview GPU pipeline (the processed one in
  `src/modules/raw-processor/components/PreviewCanvas.tsx`, the original one
  in `src/modules/raw-processor/components/OriginalGpuLayer.tsx`): it
  publishes a pipeline only once it has initialized and releases it on
  unmount or suspension; export evacuation calls that owner's release
  through
  `src/modules/raw-processor/hooks/stages/preview/usePreviewPipelineEvacuation.ts`.
  `src/modules/raw-processor/hooks/preview/useProcessedPreview.ts` renders the
  processed preview and owns its readiness, not the pipeline's lifetime;
  `src/modules/raw-processor/hooks/preview/usePreviewViewportGestures.ts` owns
  zoom and pan only, never the split; and
  `src/modules/raw-processor/hooks/preview/backing-store-resize.ts` settles
  GPU backing stores after layout resizes.
  `src/modules/raw-processor/components/PreviewStageFrame.tsx` is the stage
  markup and decides nothing.
- `src/lib/export` adapts the engine's full-resolution export to the browser:
  the export worker shell (`src/lib/export/full-res-export.worker.ts`), its
  client, OPFS and blob output sinks and the cross-tab OPFS output lifetime
  (`src/lib/export/opfs-output-lifetime.ts`), the large-resource registry,
  browser plan selection (`src/lib/export/export-plan.ts`), and export debug
  events (`src/lib/export/execution-profile.ts`). It holds no
  checkpoint store or export journal. The export algorithm and its
  fail-closed gates live in `packages/render-engine/src/export`.
- `src/lib/workers` holds the idle-terminating worker bridge for RAW decode,
  which reports generation-scoped lifecycle snapshots. Each export attempt
  runs on a worker of its own that ends with the attempt.
- `src/lib/raw` adapts the app to `@lumaforge/luma-raw-runtime`.
  `src/lib/raw/raw-runtime-host.ts` is the workflow's one RAW runtime host,
  created in `src/modules/raw-processor/hooks/useRawWorkflowRefs.ts`. It owns
  the decode bridge, the prewarm history that runtime readiness subscribes
  to, and at most one source session lease at a time. Ingest, preview restore
  after export, and export evacuation go through it; cancelling or
  superseding a lease ends the runtime generation its native work runs on, so
  that work cannot run ahead of the next load.
- `src/lib/runtime` detects browser facts: the capability vector, export
  storage (OPFS) resources, and preview GPU facts, plus the per-source preview
  GPU budget derived from them (`src/lib/runtime/preview-gpu-budget.ts`).
  Export and interactive policy decisions live in
  `packages/render-engine/src/policy`.
- `src/lib/looks` is the browser look library.
  `src/lib/looks/look-library.ts` keeps the `lumaforge.look.v1` records
  `lmfg` writes and their original source bytes in the IndexedDB database
  `lumaforge-looks`. It lists records without rebuilding them; any record
  it cannot read may come from a newer build, so it is kept and never
  removed, and only a non-record, a missing source or a refused rebuild is
  damage. It rebuilds a look on open through the look compiler's
  `rebuildLook`, resolves a source without storing it for contract trials,
  and exports a look as its untouched source, named for its format, and an
  `lmfg.contract.v1` file. An unconfirmed source is answered with its
  inspection and never stored, or, when the library holds a look from the
  same bytes, with the newest such look. A look the library holds from other
  bytes keeps its first record on an add, and Keep of that very look puts
  the new record and source in its place. A replace removes the record it
  replaces only when it writes a record of its own: onto a look the library
  keeps already, from any bytes, it leaves both. A contract change replaces a stored
  look in one transaction, and opening a look answers it with the source
  bytes it was rebuilt from. A database a newer build upgraded is reported
  as needing a newer build. Version 2 also keeps, as `lmfg` does, every
  report a compile made (`reports`, by `report_sha256`) and each artifact
  the user took with its report (`compilations`, indexed by look and by
  artifact); a contract kept over a look with compilations adds the new
  look beside it instead of replacing it. Version 3 adds, as `lmfg` claims
  them in its workspace, the LUMIX card names (`card_names`: a canonical
  name and the one artifact digest that claimed it, never released); a
  compile that offers a LUMIX file claims its name in
  `src/modules/raw-processor/services/look/compile-look.ts`, so the file
  downloads under the name its button shows.
  `src/lib/looks/card-delivery.ts` writes a LUMIX file to a card root the
  user picks where the browser has the File System Access API, as
  `lmfg look compile --out` delivers one: each name the rule gives, under a
  Web Lock of its own, is free, already the file, or passed to the next,
  claimed before it is written, never replacing a file it finds, and read
  back. The lock fences this browser's tabs; the File System Access API
  cannot create a file only if it is absent, so a writer outside this
  browser at the same moment is not fenced.
  `src/lib/looks/look-compile.ts` compiles a stored look: it rebuilds the
  look from its record and source, runs `compileLook` (an approximate
  artifact is returned for the user to accept) and names the file as its
  target delivers it. It also verifies a file against a stored look, as
  `lmfg look verify --look` does: the target the bytes are, measured
  against each report the file was taken under from that look (by the
  reproduction rule), or afresh at full strength; nothing is stored.
  `src/lib/looks/look-compile.worker.ts` runs one compile or verification
  per worker for `src/lib/looks/look-compile-client.ts`, which ends the
  worker with the answer or on cancel.
  `src/lib/looks/look-access.ts` holds the engine
  and the library a page opens on mount and closes on unmount, and says why
  it holds none; while the library cannot open, looks resolve through the
  engine alone. The page's main
  thread imports no look compiler code but two import-free modules, the
  LUMIX card-name rule (`@lumaforge/look-compiler/card-names`) and the
  verdict gates (`@lumaforge/look-compiler/verdict`, whose
  `fidelityShortfalls` names what kept a report from the next verdict): the
  worker also writes the contract file of an export.
  `src/lib/looks/look-library.worker.ts` runs ingest, rebuild and contract
  files off the main thread for `src/lib/looks/look-engine-client.ts`,
  cloning tables rather than transferring them; other tabs relist on the
  `lumaforge-looks` broadcast channel.
- `src/lib/lut/profile-resolution.ts` reads the LUT contract choices earlier
  builds stored in the browser, under the deployed FNV-1a key of the original
  cube text and parsed fields. Nothing writes them now; a stored choice
  confirms a cube the library does not hold, and the confirmed look goes into
  the library.
  `src/lib/profiles` parses and fetches online LUT catalogs and source URLs
  (catalog entries and source URLs pass one shared transport URL check). A
  catalog entry's LUT contract is mapped by `mapProfileLUTContract` in
  `packages/luma-color-runtime/src/lut-contract.ts`, which the catalog parser
  imports.
- `packages/luma-color-runtime` is pure TypeScript color math: tone,
  temperature/tint color balance, LUT contracts, transfer/gamut transforms,
  graph resolution, row-band processing, and WGSL helpers
  (`@lumaforge/luma-color-runtime/wgsl`). The TS row-band processor is the
  authoritative executor for export, `lmfg`, and the CPU preview; the WGSL
  preview must agree with it (`pnpm test:webgpu`).
- `packages/render-engine` (`@lumaforge/render-engine`) is the headless engine
  shared by `/raw` and `lmfg`. It takes capability facts as input and never
  detects them. It owns:
  - `packages/render-engine/src/export`: the authoritative full-resolution
    JPEG export (`runFullResolutionJpegExport` and its fail-closed gates),
    strip scheduling, JPEG row writers, sinks and metadata, and export
    geometry. For an HDR export the engine also encodes the gain map and
    verifies the ISO 21496-1 container. `assessProcessedExport` decides whether a probed source can
    feed the processed-window export (the app, `lmfg` export, and
    `lmfg inspect` apply it).
  - `packages/render-engine/src/geometry`: the
    `@lumaforge/render-engine/geometry` subpath, the pure 3x3 projective
    kernel export geometry runs (`applyMatrix`, `invertMatrix`, `isMatrix3`,
    `Matrix3`, `Point`). It imports no RAW, JPEG, or color runtime; the app's
    Transform imports its matrix math from here.
  - `packages/render-engine/src/preview`: the CPU preview renderer, the
    quick/bounded-HQ preview plan, the shared preview color graph
    (`resolvePreviewColorPlan`), JPEG preview encode,
    contact sheets, the CPU preview worker bridge and protocol, and the
    `lumaforge.reference-frame.v1` codec
    (`packages/render-engine/src/preview/reference-frame.ts`) for the frame
    reference renders draw.
  - `packages/render-engine/src/policy`: export and interactive policy
    decisions and resource budgets.
  - `packages/render-engine/src/manifest`: `RenderManifest` types,
    canonical-JSON `manifest_sha256`, RAW and look identity, the color
    graph descriptor (v4), the optional HDR gain-map record, and
    `parseRenderManifest` (the hash over the whole
    file, then the v2 structure and descriptor-derived look hash), which `lmfg` and `lmfg-mcp` read
    manifests through.
- `packages/look-compiler` ingests look sources and compiles, measures and
  verifies looks, in the browser and Node.
  `packages/look-compiler/src/test-set-definition.ts` declares the versioned
  scene samples and their overlapping classes. `measureLookFidelity` owns
  them and renders one continuous encoded sRGB reference through the export
  graph. Targets get copies from `copyLookTestSet` and supply unrounded
  candidate layers. A measured pipeline with its model and validation is
  required for an accepted verdict. Reports also record encoding fidelity
  when available. `packages/look-compiler/src/compile.ts` measures the decoded
  artifact and gates delivery. The compiler reads and writes Camera Raw Look
  XMP through `readAdobeXmp` and `writeAdobeXmp`.
  `packages/look-compiler/src/card-names.ts` is the LUMIX card-name rule
  the CLI and the page share (the canonical spelling, the title stem and
  digest suffix, the card entries that spell a name, and the assign loop),
  published as the import-free subpath `@lumaforge/look-compiler/card-names`.
  `packages/look-compiler/src/verdict.ts` holds the verdict gates, the
  verdict a report's layers earn and the shortfalls that kept it from the
  next one, published as the import-free subpath
  `@lumaforge/look-compiler/verdict`.
  `packages/look-compiler/src/ingest.ts` resolves look sources from bytes
  for every surface: it detects the format (a declared format, the Camera
  Raw prefix, `.json` for a recipe, a cube extension), parses cubes, LUMIX
  cubes, recipe documents and Camera Raw profiles, and builds the look and
  its record under each format's contract rules; a look kept from a
  catalog entry records the entry as its source and its title.
  `rebuildLook` reopens a stored look's source in its recorded format under
  its recorded contract and requires the recorded `look_sha256`. Its
  outcomes are values with neutral refusal codes; `lmfg` reads the files
  and maps them to its protocol.
  `packages/look-compiler/src/contract-file.ts` reads and writes
  `lmfg.contract.v1` contract files. `readAdobeXmpLut` resolves a table-only profile into a
  full-range display look on LumaForge's base. It names unsupported Camera
  Raw settings and refuses gamut extension. The color runtime maps the Adobe RGBTable
  primaries and gamma codes to registry signals in both directions. The codec,
  XMP ingest and look record reader use that mapping. The codec preserves the
  amount bounds and supported flags and verifies the embedded table's MD5.
  `packages/look-compiler/src/targets/registry.ts` lists the compile targets.
  Compile looks a target up by its ID, and verify recognizes it from the
  artifact's bytes. Each target declares its extension, media type,
  delivery kind, delivered-filename rule, options and models. The Panasonic target in
  `packages/look-compiler/src/targets/panasonic-lumix.ts` retains native
  full-strength V-Log/V-Gamut to sRGB grids when their domains match,
  bakes other supported looks through the SDR export graph at 33³ and measures
  trilinear and tetrahedral interpolation. Both layers sample the camera grid
  at the same scene point in V-Log/V-Gamut. Structural exact eligibility comes
  from the model validation and the node comparison. Compile also records
  resampling. Fresh verification marks differing grids or values with
  `nodes-differ-from-look`.
  The Camera Raw target in
  `packages/look-compiler/src/targets/adobe-rgbtable-xmp.ts` writes one RGB
  table. A full-strength display look whose single signal maps to a table
  space keeps its nodes. Other looks are computed at the grid limit (32, or
  64 by option): a display look in its input's table space, or sRGB when
  none names it, and other roles in ProPhoto/gamma 1.8. Display looks
  measure under the DNG SDK evaluator on the display image they read. Other
  roles measure under an unverified naive Camera Raw base. Each target
  declares its models by look role.
  The CLI stores immutable fidelity reports by their own digest and associates
  each artifact with its accepted reports. Each camera name has one workspace
  digest claim. Card delivery flushes a temporary file and renames it under
  the card lock. Camera Raw profiles go to their folder by a hard link that
  never replaces a file. Verification checks a LUMIX card file's assigned name
  and the requested look’s accepted reports. An explicit look with no baseline
  is measured afresh. Real-body and Camera Raw agreement are unverified.
- `packages/luma-raw-runtime` is the browser RAW metadata/decode/runtime
  boundary, including worker protocol, native artifacts, processed-window facts,
  fixtures, benchmarks, and native verification.
- `packages/luma-jpeg-runtime` is the bounded row-oriented JPEG encoder runtime.
- `packages/luma-native-artifacts` packages prebuilt WASM/worker assets for RAW
  and JPEG runtimes.
- `packages/lmfg-cli` is the `lmfg` agent-facing CLI (cpu-wasm tier). It
  composes `@lumaforge/render-engine` and the Node entries of the RAW/JPEG
  runtimes. `packages/lmfg-cli/src/services/` holds the look store, source
  cache, look source reading, color graph descriptors, preview, iterations, fail-closed export, and
  manifests. `packages/lmfg-cli/src/commands/` holds the protocol adapters, and
  `packages/lmfg-cli/src/protocol/` owns the JSON/NDJSON envelope and spec exit
  codes. The browser bridge tier is not shipped; keep `capabilities` honest
  about it. It authors no Transform geometry; `render replay` reapplies a
  recorded one (see Retained And Scheduled Slices). The package entry exports
  the workspace layout (`packages/lmfg-cli/src/workspace/paths.ts`) and the
  session and iteration record schemas (`packages/lmfg-cli/src/schemas/results.ts`).
  The shared look record and its verifying reader live in
  `packages/render-engine/src/manifest/look-record.ts`. Render params v2
  take a stored look ID or a look file path and an explicit contract. Replay
  verifies both the look hash and the original source bytes.
- `packages/lmfg-mcp` is the `lmfg-mcp` stdio MCP server. Its look tools expose the same seven commands as `lmfg look`. The tools declared in
  `packages/lmfg-mcp/src/tools.ts` map one-to-one to `lmfg` commands: each runs
  the CLI in-process and returns its envelope unchanged. Two tools are
  MCP-native, with their own result schemas and error codes and no CLI
  command: `lmfg_image_read` (`packages/lmfg-mcp/src/image.ts`: view a session
  preview, candidate, or contact sheet) and `lmfg_export_detail`
  (`packages/lmfg-mcp/src/export-detail-tool.ts`: a verified 1:1 PNG region of
  a full-resolution `lmfg` export). Both read the workspace through the CLI's
  exported layout and record schemas, and manifests through
  `parseRenderManifest`. `pnpm cli:build` builds it and `pnpm test:cli` runs
  its tests.

## Canonical Owners

Put code where its contract already lives and import it from there instead of
mirroring it. Packages never import from `src/`; the app imports shared types
from the packages.

- Color intent, tone/color/HSL math, LUT parsing and contract resolution, the
  export color graph, the row-band executor, and the HDR rendition and its
  gain map: `packages/luma-color-runtime`.
- CIELAB and CIEDE2000 are in `packages/luma-color-runtime/src/color-difference.ts`.
  Fidelity reports declare its 0.0001-degree antipode convention. On the
  wrapped side, the metric blends the complete unwrapped and wrapped
  distances to meet the standard value at an exact tie.
- Look test sets, reference evaluations, fidelity reports, the compile
  targets and codecs that use them, and look-source ingest (format
  detection, parsing, contract resolution, records and inspection) belong to
  `packages/look-compiler`.
- Full-resolution export, export geometry planning and resampling, CPU preview
  rendering and the preview plan, policy and resource budgets, and render
  manifests: `packages/render-engine`.
- RAW decode, metadata, processed windows, and the RAW worker protocol:
  `packages/luma-raw-runtime`.
- Browser fact detection: `src/lib/runtime` and `src/lib/preview`. Browser
  storage, transport, and worker shells: `src/lib/export`, `src/lib/looks`
  and `src/lib/workers`.
- Agent protocol (commands, envelopes, exit codes, workspace layout):
  `packages/lmfg-cli`; `packages/lmfg-mcp` adapts it.

Contract owners inside those homes. Extend these instead of defining a local
variant:

- `packages/luma-color-runtime/src/user-color-intent.ts` defines
  `UserColorIntent` (tone, color balance, saturation, HSL) and
  `ColorGraphIntent`, which adds continuous look strength. It owns field
  bounds, normalization and signatures. The app defaults strength to Standard
  and `lmfg` defaults `intensity` to 1.
- `packages/luma-color-runtime/src/look.ts` owns `Look`, its operators
  and its confirmed color contract. `createTableLook` resolves the declared
  signals, records an unknown input range as effective full with the
  `input-range-assumed-full` assumption, and calls `validateLook`.
  `createRecipeLook` builds a display-sRGB look from the parametric
  `recipe-rbf` operator in `packages/luma-color-runtime/src/recipe-rbf.ts`:
  each point moves the colors near its source toward its target within a
  fixed radius, and leaves the rest. Its control points and grid size are
  its identity, and its table is their bake, which executors read as they
  read a table. The
  public preview and export graph entries run this same check on each look
  they receive. `packages/luma-color-runtime/src/recipe-document.ts` reads
  the `lumaforge.recipe.v1` documents `lmfg` ingests as `recipe` file
  sources, and `writeRecipeDocument` writes them (each value as ECMAScript
  spells it, so the same bytes in every engine and an exact read back; the
  page authors a picked or set color to six decimals). `readLookInput` in
  `packages/luma-color-runtime/src/row-band-processor.ts` returns what a
  graph's look reads at scene samples, the input the executor's LUT
  sampler computes through the same code; a recipe's sources are this. Look grids accept 2–65 divisions. Generic cubes use 17³, 33³ or 65³ grids. Tagged or explicitly declared LUMIX cubes use 2–33 points per dimension. The parser requires exact RGB
  rows with finite float32 samples, and finite values for every supplied
  domain bound. Each size or domain directive may appear once, before
  the first RGB row. A malformed color-contract declaration leaves the look
  unconfirmed and names the field until the user supplies a valid contract. The browser
  retains the declaration for contract editing. The manifest hashes the effective
  contract and declared operator (a table, or a recipe's parameters) through `packages/render-engine/src/manifest/look-identity.ts`.
  Its `look.source` holds the CUBE, XMP or recipe basename, file format and byte hash or the catalog and
  entry URLs, entry ID and version, license, and verified asset hash. An entry
  opened directly records a null catalog URL. Loading a catalog look requires
  its entry document to resolve and declare an asset and contract. A failed
  entry leaves its issues on the listed row for retry.
- View: `src/lib/preview/preview-view.ts` defines `PreviewView` (view mode and
  frame-anchored compare split) and maps a mode to what each executor draws.
  The session's `viewState` owns the view once a source loads; zoom and pan
  stay with the preview viewport. Executors receive only their output
  selection. The color params (`ColorGraphIntent`) carry
  no view fields.
- Decoded preview frame identity: `DecodedPreviewFrame` in
  `src/lib/preview/preview-frame.ts`. Only
  `src/modules/raw-processor/hooks/stages/preview/useDecodedPreviewResource.ts`
  mints one, once per accepted frame (a restored frame gets a new one). The
  GPU and CPU previews, the histogram, the original reference snapshot, and
  the Transform source key their work by it and never rebuild an identity
  from dimensions, version counters, or byte lengths; a request's own
  identity stays with its consumer.
- Export output results: `packages/render-engine/src/export/jpeg/output-result.ts`.
  `src/lib/export/output-sink.ts`, the export worker and client, and the
  workflow import these types; the sink adds only OPFS addressing and
  finalization types.
- Manifest render parameters: `projectManifestRenderParams` in
  `packages/render-engine/src/manifest/render-params.ts` writes
  `render_params` for both the app
  (`src/modules/raw-processor/services/export/export-manifest.ts`) and `lmfg`
  (`packages/lmfg-cli/src/services/color-graph.ts`). A manifest read from
  outside passes `parseRenderManifest`
  (`packages/render-engine/src/manifest/parse-render-manifest.ts`) before
  `lmfg` reads its params back.
- `resolvePreviewColorPlan` in
  `packages/render-engine/src/preview/preview-color-plan.ts` returns the graph
  both preview executors draw and the histogram measures. A selected LUT
  with an unresolved or refused contract previews the edited scene with its
  pinned RAW render exposure. `src/modules/raw-processor/services/surface/raw-reason.ts`
  maps the ingestion result to the reason the surface shows.
- Surface availability:
  `src/modules/raw-processor/services/surface/derive-tool-availability.ts`
  decides each tool action separately (edit, strength, look changes,
  original view, split, export entry, full and HQ export, delivery, restore).
  The desktop rail, the mobile dock, and the compare lens read it through
  `src/modules/raw-processor/components/RawWorkflowToolProvider.tsx`; do not
  fold actions back into one compare or edit flag.
- Browser export plan: `selectExportPlan` in `src/lib/export/export-plan.ts`
  is the one entry from the export request, device facts, and interruption
  history to the engine's `deriveExportPolicy`.
- Export result currency: `src/modules/raw-processor/model/export-result.ts`
  defines the immutable identity a completed result carries, and
  `src/modules/raw-processor/services/export/export-result-identity.ts`
  captures it from the request before any work. When a look lands the page
  takes an owned copy of its table and its look hash
  (`src/modules/raw-processor/services/look/active-look.ts`). Before starting
  the worker, full export captures its own graph and descriptor through
  `captureRenderGraph` and refuses `input-changed` if that look hash differs
  from the acquired hash.
  The worker renders the snapshot and its manifest seals the captured descriptor.
  Delivery compares a sealed look hash with the request digest. Download, copy,
  share and manifest delivery go through
  `src/modules/raw-processor/services/export/export-result-actions.ts`, which
  checks after every await and right before each side effect that the
  workflow still asks for that result: the same session, source, color
  intent, look SHA-256, committed geometry, and a Transform status the result's kind
  accepts. A stale delivery has no side effect.
- Transform geometry: the matrix kernel is `@lumaforge/render-engine/geometry`
  and export planning is `packages/render-engine/src/export/geometry`. The
  manual-control composition (`composeManualTransform` in
  `src/lib/transform/transform-render.ts`, over
  `src/lib/transform/geometry/matrix.ts`) and upright detection are app-only:
  no package or CLI authors a geometry, so they stay in `src/lib/transform`.
- LUT contract composition:
  `src/modules/raw-processor/services/look/lut-contract.ts`,
  `src/modules/raw-processor/services/look/lut-picker-model.ts`, and
  `src/modules/raw-processor/services/look/lut-source-grouping.ts` compose
  contracts, picker rows and transitions, and source groups for both
  surfaces. Their output labels and profile grouping (`formatLUTContractOutput`,
  `getProfileOutputLabel`, `groupByProfile`, and their siblings) live in
  `src/modules/raw-processor/services/look/lut-contract-labels.ts`, which the
  desktop rail, the mobile Look footer, and the picker model all import.
  Both input and output use `formatLUTSignalLabel` in
  `packages/luma-color-runtime/src/lut-contract.ts` to name a gamut/transfer pair.

Known duplication. None is listed. A copy found later is listed here, with
the move that removes it, until that move lands; do not extend a listed
copy.

Retired public API. No published export is deprecated: a replaced export is
deleted in the change that replaces it, with a `### Breaking` CHANGELOG entry,
and no `@deprecated` forwarding export, compatibility re-export, or legacy
field reader takes its place. `scripts/quality/check-retired-api.mjs`
(`pnpm check:retired-api`) lists the retired names and fails when a published
entry exports one again, an exported type or value it checks regains a retired
member or an index signature that could hold one, or a checked string union
or list admits a retired literal. The check also rejects retired identifiers
in code and documents outside tests and CHANGELOGs, and `@deprecated` tags in
code outside tests.

Data the deployed build has written to users' devices is not a compatibility
path. Its readers are supported production code and stay while that data can
exist: the OPFS export outputs, including those written straight into the
active export directory before outputs moved into per-tab directories, read
by `src/lib/export/output-sink.ts` and `src/lib/export/opfs-output-lifetime.ts`;
the online LUT source registry and its removed-default tombstones in
`src/modules/raw-processor/services/look/online-lut-sources.ts`; the LUT
contract choices earlier builds stored, which
`src/lib/lut/profile-resolution.ts` reads and trusts only in the exact
canonical form they were written in; and the look library
`src/lib/looks/look-library.ts` keeps in IndexedDB, whose records a build
that cannot read yet lists as needing a newer build and never removes. The
retired API check also fails when the OPFS, online LUT source, contract
choice or look library readers it lists disappear.

Close the extraction. When you move code to its canonical owner, switch every
consumer to the owner's export and delete the old copy in the same change: no
type-only mirrors, "keep these in step" comments, or forwarding shims. This
holds for the published packages (`@lumaforge/render-engine`,
`@lumaforge/luma-raw-runtime`, `@lumaforge/luma-color-runtime`,
`@lumaforge/luma-jpeg-runtime`) too; check every consumer in the repository
and record the break as above.

## Retained And Scheduled Slices

These are owner decisions. They override cleanup advice that says otherwise.

- Transform: `/raw` Transform lives in production code. Types, upright
  geometry, the preview renderer, and its worker are in `src/lib/transform`;
  `src/modules/raw-processor/hooks/useRawTransformFeature.ts` drives
  `src/modules/raw-processor/hooks/useTransformPreview.ts`, and the preview
  overlay renders through
  `src/modules/raw-processor/components/TransformCanvas.tsx`.
  There is no `/transform-demo` route or demo module. Four paths touch a
  geometry and stay distinct:
  - preview: the app's Transform worker resamples the processed preview
    frame for the overlay; it shows the framing but is not the export
    reference;
  - export: the committed geometry is planned and resampled at full
    resolution in `packages/render-engine` before the color graph, and a
    geometry the engine cannot plan fails closed;
  - authoring: `lmfg` params carry no geometry, so neither `lmfg` nor
    `lmfg-mcp` can author a Transform;
  - replay: `lmfg render replay` reapplies the geometry a full-resolution
    export manifest records, through the same engine planner and executor,
    after checking before any decode that it plans from the recorded source
    frame to the recorded output, and refuses preview and candidate
    manifests that record one.
- DCP calibration: the app slice (stage hook, service, atoms, and the
  calibration catalog and DCP params parsers) is removed, and the workflow
  applies no camera calibration. The LUT catalog parser rejects calibration
  documents through its generic `invalid-catalog` check. The runtime side
  stays:
  `applyCalibration` in `@lumaforge/luma-raw-runtime`, `solveDcpInterpolation`
  in `@lumaforge/luma-color-runtime`, and the manifest's null `calibration`
  slot.
- Panasonic LUMIX `.cube` is the first compile target and Camera Raw Look
  XMP the second. Nikon NP3 is postponed. Refuse NP3 compile and ingest.
- Color-graph and look identities cover declared parameters, operator IDs,
  and literal constants. Executors recompute derived values. Spell numbers
  with LumaForge's canonical number encoder so identities agree across
  JavaScript engines.
- Online LUT catalog activation is lazy.
  `src/modules/raw-processor/hooks/useOnlineLutSources.ts` requests no catalog
  when it mounts. A listed source (the default or a saved one) is requested
  when a surface that shows its catalog asks for it: opening that source in
  the desktop look library, the mobile Look strip coming on screen, or the
  mobile Looks sheet opening. A `?luts=` link, adding a source, and Refresh
  request at once; a failed source waits for Retry or Refresh. `?luts=` deep
  links and Share stay.
- Export interruption is a hint, not a recovery.
  `src/modules/raw-processor/services/export/export-interruption.ts` writes a
  bounded, attempt-scoped marker per export, located by the source's file
  tuple (name, size, last modified) and owned by the page that started it.
  When the same file is loaded again after an attempt was left running by a
  page that is gone, or ended in a resource failure, the export panels say
  so, and the next export the user starts gets the safer plan (fewer rows,
  one worker). Nothing resumes partial output, reselects a source, or exports
  on its own; the app writes no export journal or checkpoint. Do not add
  source reselection or automatic re-export.
- HDR gain map export and its preview views. `resolveHdrGainMapSupport` in
  `packages/luma-color-runtime/src/hdr-gain-map.ts` decides which graphs have
  an HDR rendition. `resolveLookRenditions` in
  `packages/luma-color-runtime/src/look.ts` derives it from the contract: scene-creative with a
  log output, or any role with a PQ or HLG output, whose display light and
  SDR picture `packages/luma-color-runtime/src/hdr-output.ts` defines. Then
  the engine writes and verifies the ISO 21496-1 container in
  `packages/render-engine/src/export/jpeg/gain-map-container.ts`. HDR export
  uses ISO 21496-1 only. Ultra HDR v1 XMP assumes gains in the primary's
  color space and cannot describe these BT.2020 gains. HQ preview JPEGs
  are SDR. The preview's views
  (`src/modules/raw-processor/services/preview/hdr-preview-output.ts`, chosen
  through `src/modules/raw-processor/components/shared/HdrPreviewControl.tsx`)
  are view state: the HDR picture only on a WebGPU canvas that keeps extended
  tone mapping on a screen that reports high dynamic range, the above-SDR and
  stop-down views on either executor, and none under a Transform overlay.
  The choice returns to SDR when the option goes off, an export starts, or
  the mobile export panel closes. No preview view is proof of the file; an
  HDR display showing the exported JPEG is.
- The RAW render exposure is pinned per source: the first quick frame sets it
  (`src/modules/raw-processor/hooks/stages/preview/useDecodedPreviewResource.ts`),
  and bounded-HQ frames, preview restored after export, and the export carry
  the same value until the source is replaced or reset. `lmfg` measures
  automatic exposure on the same standard quick frame.
- The app encodes every JPEG, full-resolution and HQ preview export alike, at
  the one quality `EXPORT_JPEG_QUALITY` (0.92) in
  `src/modules/raw-processor/services/export/export-system.ts`. There is no
  quality option, and the internal performance preference sizes the export
  plan without changing the quality. The engine encodes the HDR gain map
  at `HDR_GAIN_MAP_JPEG_QUALITY_PERCENT` (98) in
  `packages/render-engine/src/export/jpeg/gain-map-container.ts`.

## UI And Design Boundaries

- `/raw` is a fixed cool-slate darkroom defined by `--color-lf-*` tokens in
  `src/styles/tailwind.css` `@theme`. It ignores `data-theme`.
- The landing page uses a cool-slate palette under `.lf-landing` in
  `src/modules/landing/landing.css` that is derived from the darkroom
  aesthetic.
  Landing-specific `--lf-*` tokens (surface, text, accent) are intentionally
  aligned with the app's `--color-lf-*` hue family (hue 255, low chroma) so
  the two surfaces feel like the same product.
- Read `DESIGN.md` "Theme contract" before touching tokens or theme code.
- Before adding or restyling UI, read
  `docs/ANTI_AI_SLOP_GUARDRAILS.md`: the standing anti-AI-slop
  checklist (register-aware reflex bans plus the preview-vs-export
  functional-slop rule).
- Follow existing UI boundaries:
  - primitives in `src/components/ui`
  - shared app components in `src/components/common`
  - domain behavior in `src/modules/<domain>`
- For UI work, start from stable primitives and the existing styling system:
  - prefer Radix-backed primitives or existing app components for interactive
    controls and overlays.
  - use Tailwind utilities, `--color-lf-*` tokens, and small component
    refinements to finish visual polish.
  - do not start by hand-rolling raw HTML or standalone vanilla CSS when an
    existing primitive, component, Tailwind utility, or theme token can cover
    the need.
- Desktop and mobile `/raw` surfaces are separate UX boundaries. If the user
  splits desktop and mobile follow-ups, preserve that boundary.
- Mobile `/raw` should stay preview-first with persistent topbar and bottom
  toolbar. Do not import desktop paper/sheet language into mobile just to signal
  "correspondence"; express parity through structure, copy, or motion.
- Shared copy with the same meaning across surfaces should use a shared i18n
  key instead of manually syncing duplicate strings.
- Use lucide icons when available. Keep touch targets explicit and stable on
  mobile.

## RAW Workflow Guardrails

- Keep preview and export responsibilities distinct. Interactive preview and
  authoritative export may share color intent, but they are not interchangeable
  executors.
- The current compare fallback ladder is
  `dual-gpu -> jpeg-fallback -> processed-only`. Do not revive old
  `dual-webgl`, `shader`, or `css-snapshot` vocabulary.
- `embedded-fallback` in
  `src/modules/raw-processor/services/compare/compare-render-mode.ts` shows the
  camera's embedded JPEG as a provisional reference while neither a dual-GPU
  original nor a JPEG snapshot is ready. It is a camera-rendered stand-in, not
  another technical-original rung of the ladder; do not present it as one.
- Compare split state is frame-anchored. Photo clipping and zoom/pan are derived
  from the committed frame split; avoid mixing photo-space and frame-space state.
  A split drag moves only CSS and commits the split once, when the gesture
  ends.
- The CPU preview has no split surface, but it still shows the original: the
  desktop CPU stage has a processed/original toggle under the photo, and the
  mobile compare lens toggles the original (a hold peeks). Split commands are
  refused there while the original view stays available; keep the `split` and
  `originalView` actions separate.
- Original reference snapshots are capped and lifecycle-managed. Treat object
  URL release as part of the compare contract.
- The Adjust workflow is shared color-pipeline behavior, not a local UI-only
  tweak. Tone, color, and HSL params flow through preview, histogram, export,
  CPU preview, and mobile focus/list UI.
- Desktop Adjust lives in
  `src/modules/raw-processor/components/tools/AdjustTool.tsx`, which composes
  `ToneTool`, `ColorTool`, and `HSLTool`; mobile Adjust uses `AdjustListPanel`,
  `ToneListPanel`, `ColorListPanel`, `HSLListPanel`, `AdjustSliderRow`, and
  `ScrubValueHud`. Transform is `TransformTool` on desktop and
  `TransformListPanel` on mobile.
- The stable color insertion point for user tone and color balance is after
  raw-render exposure and before LUT input conversion.
- Transform geometry is not a color step: export resamples it before the color
  graph and paints the matte in output space afterwards, and the preview must
  show the same framing.
- CPU preview/degraded mode must have a usable startup/empty-state path.
  Production validation should include `/raw?forcePreview=cpu` when touching
  degraded-preview behavior.

## Docs

- Do not commit spec, plan, audit, or execution-plan documents. Code, tests,
  commit messages, this file, `DESIGN.md`, and `PRODUCT.md` are the durable
  record. If a workflow or agent skill wants to write one (for example under
  `docs/superpowers/`), keep it out of the repository unless the user asks.
- `docs/` holds user guides plus living references
  (`docs/PERFORMANCE_RESOURCE_MANAGEMENT.md`,
  `docs/ANTI_AI_SLOP_GUARDRAILS.md`).
  Update them when the behavior they describe changes.
- `README.md`, `docs/README.md`, and the user guides each have a Chinese
  twin (`README_zh.md`, `docs/README_zh.md`, and the `_zh` guides). Change a
  pair together so both say the same thing.
- Write every repository path in this file and in
  `docs/PERFORMANCE_RESOURCE_MANAGEMENT.md` in full from the repository root.
  `pnpm check:agent-paths` fails on a backticked path in either that does not
  resolve; CI runs it on every change, docs-only ones included.
- Code comments state the rule in place; do not point them at design
  documents or spec section numbers.
- Keep docs self-contained when the user asks for calculation or architecture
  explanations. Links are provenance, not required reading.

## Git Worktree Policy

- Default to direct work on local `main` for small coherent changes.
- If new work needs isolation, prefer repo-local worktrees under
  `.worktrees/<branch-name>` using `pnpm worktree <branch>`.
- Do not default to external worktree paths for this repo.
- When the user asks to deliver to `main` with linear history, rebase and use
  `git merge --ff-only`; avoid merge commits.
- Never revert unrelated user changes. If the worktree is dirty, inspect enough
  to avoid clobbering it.

## Verification

- Definition of Done requires fresh evidence. Report the exact commands and
  outcomes.
- Use progressive verification so UI iteration does not pay native/runtime build
  costs on every batch:
  - UI-only `/raw` or shared component edits: start with `pnpm test:ui` and a
    focused lint command, or `pnpm lint` when autofix is intended.
  - App-surface changes under `src`, `scripts`, or non-native package adapters:
    run `pnpm lint:check`, `pnpm test:app`, `pnpm native:prepare`, and
    `LUMAFORGE_NATIVE_RUNTIME_MODE=prebuilt pnpm build`.
  - Runtime contract changes under `packages/luma-*-runtime`,
    `packages/render-engine`, `src/lib/export`, `src/lib/raw`,
    `src/lib/runtime`, or `src/lib/workers`: run `pnpm test:runtime` plus
    touched package `typecheck`, `test`, and `build` commands.
    `pnpm test:runtime` does not run the render-engine tests; for engine
    changes run `pnpm cli:build:deps` (the engine tests resolve the built
    runtime packages), then `pnpm --filter @lumaforge/render-engine test`.
  - Native source changes under `packages/luma-raw-runtime/native/` or
    `packages/luma-jpeg-runtime/native/`: run relevant `build:native`,
    `native:verify`, and native smoke commands; CI runs them in the
    `native` job.
  - Changes under `packages/luma-native-artifacts`: its version names the
    prebuilt artifacts `pnpm native:prepare` fetches, and
    `packages/luma-native-artifacts/load-for-node.mjs` loads them in Node.
    Run `LUMAFORGE_NATIVE_RUNTIME_MODE=prebuilt pnpm native:prepare`,
    `pnpm --filter @lumaforge/luma-native-artifacts test`, the prebuilt
    build with `pnpm run deploy:check`, and
    `LMFG_REQUIRE_FIXTURE=1 pnpm test:cli`; CI checks them in the `app` and
    `cli` jobs. The `native` job builds the runtimes from source and never
    reads the prebuilt artifacts.
  - CLI or MCP changes under `packages/lmfg-cli` or `packages/lmfg-mcp`: run
    `pnpm cli:build` once, then the touched package's typecheck
    (`pnpm --filter @lumaforge/lmfg-cli typecheck`,
    `pnpm --filter @lumaforge/lmfg-mcp typecheck`) and
    `LMFG_REQUIRE_FIXTURE=1 pnpm test:cli`, which runs both packages' suites.
    The e2e suites need the public DNG fixture
    (`pnpm --filter @lumaforge/luma-raw-runtime fixtures:fetch-public`);
    without `LMFG_REQUIRE_FIXTURE=1` the fixture-gated specs skip instead of
    failing, which is only acceptable for local UI-only iteration.
  - Manifest contract changes under `packages/render-engine/src/manifest`
    affect both the CLI and the browser export manifest: run the render-engine
    tests, `pnpm test:cli`, and `src/modules/raw-processor/services/export`
    app tests together.
  - Look compiler changes under `packages/look-compiler`: build dependencies
    with `pnpm cli:build:deps`, then run the package's typecheck, test and
    build scripts. The CI CLI matrix also tests it on the Node floor.
  - Repository tooling and browser specs: `pnpm typecheck:tooling` checks
    the root TypeScript configs and the TypeScript under `scripts/` and
    `plugins/` (`tsconfig.tooling.json`), and `pnpm typecheck:browser` checks
    `tests/browser/tsconfig.json`. The color and JPEG runtime tests
    typecheck with `pnpm typecheck:runtime-tests`.
  - The reference frame: `pnpm reference-frame:check` decodes the locked
    `reference-frame` fixture
    (`pnpm --filter @lumaforge/luma-raw-runtime fixtures:fetch-reference`)
    through the built packages and the prebuilt runtime, so run
    `LUMAFORGE_NATIVE_RUNTIME_MODE=prebuilt pnpm native:prepare` and
    `pnpm cli:build` first, and compares the committed asset's header and
    samples with it; then the built `lmfg` renders the fixture
    (`render preview --max-pixels 600000`, without a look and with one at
    the page's default strength) and its JPEG must equal the committed
    frame rendered and encoded the same way
    (`scripts/reference-frame/lmfg-render-parity.mjs`). The CI `cli` job
    runs it on one runner.
  - Parity with `lmfg`: `tests/browser/raw-look-parity.spec.ts` runs the
    built `lmfg` (`pnpm cli:build` first; `tests/browser/support/lmfg.ts`
    refuses an lmfg build older than any of its package sources) against
    what the page keeps, compiles and draws:
    look identities exact on both engines, compiled files the same bytes on
    Chromium, and the page's report accepted by `lmfg look verify` on both
    (reports are measurements: Chromium's V8 and Node's differ in the last
    bits, so their digests differ). The CI `parity` job runs it on Chromium
    and WebKit when the app's sources or build inputs, the look compiler,
    the CLI, the color runtime or the render engine change.
  - Structure and retired API: `pnpm check:structure` and
    `pnpm check:retired-api` (see Retired public API under Canonical Owners)
    read the whole repository; run them after removing or moving an export.
- Default closeout verification for broad app changes remains:
  - `pnpm lint`
  - `pnpm test:run`
  - `pnpm build`
- `pnpm test:run` is the full Vitest sweep: `vitest.config.ts` names the
  `app` and `tooling` projects and one project per workspace package, named
  after its directory (for example `vitest run --project lmfg-mcp`). Each
  package keeps its own config, so the aggregate runs a package's tests in
  that package's environment, over every test file the config matches. The
  RAW and JPEG runtime configs set no `include`, so the aggregate also runs
  `packages/luma-raw-runtime/src/native-smoke.test.ts` and
  `packages/luma-jpeg-runtime/src/native-smoke.test.ts`, which fail without a
  native build, and `packages/luma-raw-runtime/benchmarks/bench-provenance.test.ts`;
  those packages' `test` scripts leave all three out, and their
  `test:native-smoke` scripts run the smokes. `pnpm test:app` runs the `app`,
  `tooling`, and `luma-color-runtime` projects. Do not make `pnpm test:run`
  the first command after every UI batch when `pnpm test:ui` or
  `pnpm test:app` gives the faster signal needed for the current scope.
- User-visible `/raw` behavior changes should include browser validation when
  the change affects interaction, rendering, export handoff, or mobile/WebKit
  behavior.
- Browser specs live under `tests/browser`. On a fresh checkout build their
  manifest-parser dependencies with `pnpm cli:build:deps`, as the CI app job
  does before its Chromium smoke tests. Use `pnpm test:browser` or a focused
  `pnpm exec playwright test <spec>` run as appropriate.
- Changes to WGSL, `src/lib/webgpu`, or the color graph must keep
  `pnpm test:webgpu` green: it holds the WebGPU preview to the TS export
  executor on synthetic scenes (Chromium SwiftShader). The `chromium-desktop`
  Playwright project runs software WebGPU; the WebKit project has no WebGPU and
  exercises the CPU preview.
- Built-app preview validation can use `pnpm serve` or
  `pnpm exec vite preview` after `pnpm build`.
- Tests use the shared fixtures in
  `src/modules/raw-processor/test-support/builders.ts` (sessions, decoded
  frames, Transform states, LUT cubes) and
  `src/modules/raw-processor/test-support/web-locks.ts`; extend them instead
  of hand-writing literals. Cover a contract once, at the lowest layer that
  owns it.
- CI (`.github/workflows/build.yml`) runs every job on manual dispatch or
  whenever it cannot compare the event's base commit with the checked-out
  head. This includes an empty or zero base SHA and a base commit missing
  from the checkout after a force push. When the comparison succeeds, a
  change to the workflow, its setup action, `.node-version`, `package.json`,
  `pnpm-lock.yaml`, or `pnpm-workspace.yaml` runs every job. The aggregate
  `build` job requires `changes` and `quality` to succeed. Each path-selected
  job must succeed or be skipped. `scripts/quality/build-paths.test.mjs`
  covers the selection and the aggregate gate.
  `quality` runs on every change, including docs-only updates. It runs
  the path check above, `scripts/quality/check-test-projects.mjs`
  (each test file runs in exactly one Vitest project), `pnpm lint:check`
  (with the module ownership rule in `plugins/eslint-import-boundaries.mjs`),
  `pnpm typecheck:tooling`, `pnpm check:structure` (knip, then import
  cycles; no baseline), and `pnpm check:retired-api`.

## When Unsure

- Follow the current code over old agent habits.
- Follow README and DESIGN.md over generic frontend assumptions.
- Search the repo before relying on memory for names, paths, or runtime
  boundaries.
- Keep each look's contract explicit and its reference render reproducible.
