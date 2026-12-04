<div align="right"><strong>🇬🇧English</strong> | <strong><a href="./README_zh.md">🇨🇳中文</a></strong></div>

# LumaForge

<p align="center">
  <img src="./public/favicon.png" width="88" height="88" alt="LumaForge" />
</p>

<p align="center">
  <strong>The reference implementation and compiler for photographic looks.</strong>
</p>

<p align="center">
  Keep a look with its color contract, apply it to a camera RAW in the
  browser and export a full-resolution JPEG, compile it for a LUMIX camera or
  Camera Raw with measured fidelity, and verify a file against it.
</p>

<p align="center">
  <a href="https://luma.ichr.me/raw"><strong>Open the RAW lab</strong></a>
  ·
  <a href="https://luma.ichr.me">Product page</a>
  ·
  <a href="./docs/README.md">Help</a>
  ·
  <a href="#local-development">Run locally</a>
  ·
  <a href="#architecture">Architecture</a>
</p>

<p align="center">
  <a href="https://github.com/chralpha/lumaforge/actions/workflows/build.yml">
    <img alt="Build" src="https://github.com/chralpha/lumaforge/actions/workflows/build.yml/badge.svg" />
  </a>
  <a href="./LICENSE">
    <img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" />
  </a>
  <img alt="pnpm" src="https://img.shields.io/badge/package%20manager-pnpm-F69220.svg" />
  <img alt="Browser-local" src="https://img.shields.io/badge/processing-browser--local-2f6fed.svg" />
</p>

## The Promise

Many photographers already have looks they like: camera looks, film recipes,
cinematic finishes, or a small personal collection of `.cube` files.
A look can only be trusted with its color contract: what kind of image it
expects and what kind of image it produces.
LumaForge settles that contract once, gives the look an identity, and then
uses the same look everywhere, without asking the user to study every detail
of gamuts, log curves, signal ranges, and output transforms first.

LumaForge does four things with a look, in the browser and from the command
line:

```text
ingest a look -> apply it to a RAW -> compile it for a camera or Camera Raw -> verify a file against it
```

In the browser, the RAW lab is where a look meets a photo:

```text
single RAW file -> preview -> look -> compare -> JPEG export
```

It keeps the source image on the device, turns the color details a look needs
into guided contract choices, and lets the user stay focused on finishing the
photo.

## Why It Feels Simple

| What the user wants               | How LumaForge helps                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Try favorite looks on RAW photos. | Add a `.cube` LUT, a Camera Raw profile or a recipe, or try a catalog entry; choose a LUT's input and output profile with plain labels. |
| See the image quickly.            | Use embedded, quick, and bounded HQ preview stages.                                                                                     |
| Keep the looks you trust.         | Keep each look, with its contract and its original file, in the browser's look library.                                                 |
| Keep the photo private.           | Process the selected file locally in the browser.                                                                                       |
| Finish one photo without setup.   | Avoid accounts, uploads, native helpers, and license managers.                                                                          |
| Export confidently.               | Rebuild the full-resolution JPEG through the worker path when the source and contract are supported.                                    |
| Take a look to the camera.        | Compile a LUMIX `.CUBE` or a Camera Raw profile, and see how far it is from the look before you take the file.                          |

Professional tools such as Lightroom, Capture One, and DaVinci Resolve remain
excellent when a photographer wants full editing control, catalogs, node graphs,
or production-grade grading freedom.
LumaForge chooses a smaller, friendlier
route for the moment when someone simply wants to turn one RAW file into a
finished JPEG with a look they already enjoy, and to carry that look to a
camera or to Camera Raw.

## What You Can Do

- Load a single RAW file locally from common camera formats such as ARW, NEF,
  RAF, RW2, ORF, DNG, CR2, CR3, PEF, SRW, IIQ, 3FR, FFF, and related RAW
  extensions.
- See an early visible image through embedded, quick, and bounded HQ preview
  stages.
- See the active look before you open a RAW: the lab shows a bundled
  reference scene, a real photograph, without the look and with it.
- Compare original and processed output: a split with the WebGPU preview, or
  an original toggle in the slower CPU preview. On a phone the compare lens
  sits on the photo, and a hold peeks at the original.
- Add a look: a `.cube` LUT (LUMIX Photo Style cubes included) with its input
  and output contract, a Camera Raw `.xmp` profile, or a LumaForge `.json`
  recipe. A file whose contract is known goes into the browser's look library
  as you add it. A file that still needs its contract, an entry from an online
  catalog (the LumaForge catalog, or another you add by URL), and any contract
  you try are trials that store nothing until you choose Keep. A kept look
  exports as its untouched source plus a contract file, which `lmfg` reads
  back to the same look.
- Author a recipe: pick colors from the photo and set what each one becomes,
  as Lightness, Chroma and Hue. Colors near each point follow it.
- Fine-tune with a bounded set of controls: exposure, contrast, highlights,
  shadows, whites, and blacks; temperature and tint; saturation and vibrance;
  eight HSL bands; and look strength. They stop short of a full development
  cockpit, and the export reproduces every one of them.
- Straighten and reframe with Transform: upright modes, manual vertical and
  horizontal perspective, rotate, aspect, scale, and offset, with constrained
  crop on by default. The full-resolution export reproduces the committed
  framing and refuses a geometry it cannot plan.
- Work with profile families such as ARRI LogC, RED Log3G10, Sony S-Log,
  Panasonic V-Log, Fujifilm F-Log, Canon Log, Nikon N-Log, ACES, Rec.2100 HLG
  and PQ inputs and outputs, and display sRGB. A LUT that outputs HLG or PQ
  gets its SDR picture by rolling the highlights off onto SDR white
  (ITU-R BT.2390).
- Export a full-resolution JPEG (quality 0.92) through a bounded worker path,
  with download, share, and clipboard actions where the browser supports them.
  If an earlier export of the same file was interrupted, the next export you
  start uses a safer setting; nothing resumes or exports on its own.
- Add an HDR gain map to the full-resolution JPEG when the look uses no LUT,
  a creative LUT that outputs camera log, or a LUT that outputs HLG or PQ.
  Every viewer can read the same SDR JPEG. A viewer that reads ISO 21496-1
  gain maps can show the HDR rendition on an HDR display, with a nominal peak
  of 1000 nits. The preview shows the HDR picture on an HDR screen in a WebGPU
  browser. On any screen it can show the parts above SDR white or the picture
  stopped down to fit SDR.
- Compile a kept look for a LUMIX camera (`.CUBE`) or for Camera Raw (`.xmp`,
  with a table grid limit of 32³ or 64³) at the strength you set; Adjust edits are not in
  the file. Before you take the file, the result shows its verdict (Exact,
  Close, Approximate or Refused) and its ΔE00 p50 and p95 against the look's
  reference render. An approximate file asks you to confirm first, and a
  refused compile gives no file.
- Take a LUMIX file to the camera under a card name of at most eight
  characters. Where the browser can write to a folder you pick (desktop
  Chromium-family browsers), Write to card… puts it in the card's root without
  replacing any file there. For a Camera Raw profile, the lab names the
  folders Camera Raw loads profiles from.
- Verify a LUMIX or Camera Raw file against a kept look: Match, Borderline or
  Mismatch against the report the file was taken with, or a fresh
  measurement.

## LUT Contracts

The color path is scene-referred until final JPEG output:

```text
RAW file
-> @lumaforge/luma-raw-runtime
-> metadata, embedded preview, quick/HQ decode, export capability facts
-> Linear ProPhoto scene-referred working image
-> white balance, tone, saturation, and HSL adjustments
-> the look's input gamut and transfer/log encoding
-> the look's table (.cube LUT, Camera Raw profile, or baked recipe), at the chosen strength
-> the look's declared output transform
-> Rec.709/sRGB JPEG output
```

At export, a committed Transform is resampled at full resolution before this
color path runs.

With the HDR gain map on, the export also renders the scene the look
produces as a BT.2100-style HDR picture (BT.2020 primaries, reference white
at 203 nits, nominal peak of 1000 nits) and stores its ratio to the SDR JPEG
as an ISO 21496-1 gain map. The SDR JPEG keeps the bytes a plain export writes;
only the gain map and its metadata are added around it. Without a LUT that
scene is the adjusted one. A creative LUT whose output is camera log maps
scene light to scene light, so its output, decoded and mixed in at the chosen
strength, is the scene. A LUT whose output is HLG or PQ already is an HDR
picture: shown on the BT.2100 reference display and mixed in the same way,
it is the HDR picture, and the SDR JPEG is that picture with its highlights
rolled off onto SDR white. A full-resolution HDR export requires one of these
renditions. SDR display outputs (Camera Raw profiles and recipes among them)
and log outputs with other roles can still be exported as ordinary SDR JPEGs.

LUT contracts are the small bit of structure that lets LumaForge apply creative
looks to RAW files without making the user build a color pipeline by hand.
When
the LUT already carries useful metadata, LumaForge can use it.
When it needs
more information, the app asks for the LUT input and output profile with a
searchable contract browser.
A Camera Raw profile and a recipe fix their own contract, so they never ask.

If the selected source file or LUT contract is not supported by the
full-resolution export path yet, LumaForge explains what is missing and holds
export until the final JPEG can be reproduced by the authoritative worker path.

## Compiling Looks

A compile turns a kept look into a file a camera or an editor applies:

- LUMIX (`.CUBE`): an SDR LUT for a Panasonic LUMIX camera's LUT library. At
  full strength, a look whose table already maps full-range V-Log/V-Gamut to
  full-range sRGB over the unit domain, on a grid a camera takes (2 to 33
  points), keeps its own nodes; other looks are baked through the SDR export
  graph at 33³.
- Camera Raw (`.xmp`): a Camera Raw Look profile with one RGB table. The grid
  you choose, 32³ or 64³, is a limit: at full strength a look whose table fits
  it, maps a Camera Raw table space, spans the unit domain and keeps every
  sample between 0 and 1 keeps its own grid; other looks are computed at the
  limit. A table over 32³ needs Camera Raw 18.7 or later.

A look whose input is an HDR signal (PQ or HLG) is refused by both targets.

LumaForge decodes the file it wrote and measures it against the look's
reference render: the look as LumaForge's own export graph renders it, over a
fixed, versioned test set of scene colors (grays, a lattice of colors,
ColorChecker patches at three exposures, and highlights above white). The
difference is reported as CIEDE2000 (ΔE00) percentiles, and the target's
thresholds turn it into a verdict: Exact, Close, Approximate or Refused.
Exact and close files are delivered, an approximate one only once the user
accepts it, and a refused compile delivers nothing. The measurement runs
through a model of how the camera or Camera Raw applies the file; agreement
with a LUMIX body or with Camera Raw itself has not been verified.

## Product Boundary

LumaForge's web app is a browser-local RAW lab and look library.
The current supported baseline
is a modern desktop browser with WebGPU. Browsers without WebGPU use a slower
CPU preview with the same color output as export.
Mobile browsers, unusual RAW layouts,
and files that cannot expose the required processed-window facts may be marked
experimental or unsupported.

The product deliberately does not include:

- cloud upload as a requirement;
- accounts or photo catalogs;
- batch processing;
- a local daemon or native helper;
- a full desktop-style RAW development panel;
- AI denoise, masking, lens correction, or unlimited adjustment stacks.

## Architecture

The app is split around the same boundary the product sells: interactive preview
and authoritative export share color intent, but they are not the same executor.

- `packages/luma-raw-runtime`: browser RAW metadata, preview extraction, decode
  sessions, processed-window access, export capability facts, and pinned native
  artifacts.
- `packages/luma-color-runtime`: pure TypeScript color math, LUT contracts,
  transfer/gamut transforms, graph logic, row processing, and WGSL helpers.
- `packages/luma-jpeg-runtime`: bounded row-oriented JPEG encoding.
- `packages/render-engine`: the headless engine shared by `/raw` and `lmfg`:
  full-resolution export and its fail-closed gates, export geometry, the CPU
  preview renderer, resource policy, and render manifests.
- `packages/look-compiler`: look ingest shared by `/raw` and `lmfg` (format
  detection, parsing, and contract resolution for `.cube`, LUMIX cube, Camera
  Raw `.xmp`, and recipe sources), look records, the versioned test set,
  fidelity reports, and the LUMIX and Camera Raw compile targets.
- `src/lib/webgpu`: WebGPU interactive preview rendering. Without WebGPU the
  preview falls back to the engine's CPU preview worker.
- `src/lib/export`: the browser worker shell and output sinks for the engine's
  full-resolution export.
- `src/lib/looks`: the browser look library in IndexedDB (the same look
  records `lmfg` writes, with their source bytes, fidelity reports, the files
  taken from each compile, and claimed LUMIX card names), the workers that
  ingest, compile, and verify looks, and writing a LUMIX file to a card.
- `src/lib/transform`: the Transform controls' geometry, upright detection,
  and the preview worker that shows the framing; export reproduces the
  committed geometry in the engine.
- `src/modules/raw-processor`: the `/raw` workflow for upload, preview, the
  active look and the look library, recipes, LUT contract selection, Adjust,
  Transform, compare, compile and verify, status, and export actions.

### Command line: `lmfg`

`packages/lmfg-cli` ships `lmfg`, a Node.js CLI for agents and scripts. It
inspects, ingests, fetches, shows, lists, compiles, and verifies looks
(`lmfg look …`), runs the same RAW → look → export pipeline headlessly with
sealed render manifests, replays recorded renders, and verifies manifests.
Its params carry no geometry, so it cannot author a Transform;
`render replay` reapplies the geometry a full-resolution export manifest
records. See `packages/lmfg-cli/README.md` for the agent loop, JSON protocol,
and exit codes. `packages/lmfg-mcp` serves the same commands, plus two
image-reading tools, over MCP stdio. Build both with `pnpm cli:build`.

The browser and `lmfg` share the look compiler and the render engine, so they
agree on a look:

- A look kept in the browser has the `look_sha256` that `lmfg look ingest`
  gives it, in Chromium and in WebKit.
- A file compiled in Chromium has the same bytes as the one
  `lmfg look compile` writes from the same look and settings.
- A fidelity report the browser records is reproduced by `lmfg look verify`
  within its tolerance (0.02 ΔE00) rather than byte for byte, because
  JavaScript engines differ in the last bits of their math.
- The reference scene the lab shows before a RAW opens is the picture
  `lmfg render preview --max-pixels 600000` renders from the same RAW.

`tests/browser/raw-look-parity.spec.ts` checks the first three against the
built `lmfg`.

## Local Development

Requirements:

- The Node.js version in [.node-version](.node-version)
- pnpm 12.23.0
- A modern desktop browser with WebGPU

Install dependencies:

```bash
pnpm install
```

Start the development server:

```bash
pnpm dev
```

Open:

```text
http://localhost:5173/raw
```

Common checks:

```bash
pnpm lint
pnpm test:run
pnpm build
```

Scoped checks for a smaller change:

```bash
pnpm test:app        # app, tooling, and color runtime tests
pnpm test:runtime    # runtime packages and the app's runtime adapters
pnpm test:cli        # lmfg and lmfg-mcp (cli:build first)
pnpm test:webgpu     # WebGPU preview against the export executor
pnpm test:browser    # Playwright specs under tests/browser
pnpm check:structure # unused code and import cycles
```

`AGENTS.md` maps which checks a change needs and where each contract lives.

This repository uses `pnpm` only.

## Native Runtime

The RAW and JPEG runtimes are workspace packages.
Their native inputs are pinned
and rebuilt from recorded sources.
Do not make the app depend on `libraw-wasm`,
`LibRaw-Wasm`, or local baseline artifact paths; the current RAW boundary is
`@lumaforge/luma-raw-runtime`.

Production builds prefer the prebuilt `@lumaforge/luma-native-artifacts` package
when its native files are available.
Development serving defaults to workspace
source artifacts.
Override selection with `LUMAFORGE_NATIVE_RUNTIME_MODE`:

- `auto`: prefer prebuilt artifacts, then fall back to workspace artifacts.
- `prebuilt`: require `@lumaforge/luma-native-artifacts` artifacts.
- `source`: require workspace `packages/*/dist/native` artifacts.

Native commands:

```bash
pnpm native:prepare
pnpm native:build
pnpm native:verify
pnpm --filter @lumaforge/luma-raw-runtime test
```

Before publishing refreshed native artifacts:

```bash
pnpm native:build
pnpm native:verify
pnpm native:artifacts:sync
pnpm native:artifacts:verify
pnpm native:artifacts:pack
```

Public RAW smoke fixtures can be fetched with:

```bash
pnpm --filter @lumaforge/luma-raw-runtime fixtures:fetch-public
```

## Contributing

Keep contributions aligned with the product boundary: looks with explicit
contracts and stable identities, one RAW file, local preview, comparison,
trustworthy JPEG export, and compiled files whose fidelity is measured.
Color and LUT
changes should keep contracts explicit: declared input gamut, transfer/log
curve, LUT role, output handling, and export-readiness behavior should remain
clear to users.

## License

LumaForge is distributed under GPL-3.0.
See [LICENSE](./LICENSE).

The RAW and native artifact packages carry third-party native notices for
LibRaw, Little CMS, libjpeg-turbo, and the pinned Emscripten toolchain.
See
[packages/luma-raw-runtime/THIRD_PARTY_NOTICES.md](./packages/luma-raw-runtime/THIRD_PARTY_NOTICES.md)
before redistributing native artifacts.
