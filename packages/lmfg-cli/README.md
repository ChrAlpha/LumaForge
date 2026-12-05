# @lumaforge/lmfg-cli

`lmfg` is the agent-friendly, reproducible RAW rendering and photographic look CLI for LumaForge.
It drives the same headless engine the browser app uses
(`@lumaforge/render-engine` over the `luma-raw`, `luma-color`, and `luma-jpeg`
runtimes) from Node.js, and records every render in a sealed `RenderManifest`.

This release ships the **cpu-wasm tier**: in-process WebAssembly decode, CPU
color pipeline, and the authoritative full-resolution JPEG export. The browser
bridge tier (WebGPU via Playwright) is not included; `lmfg capabilities` reports
it as unavailable and `--tier browser` exits with code 3.

Requires Node.js 22.12.0 or newer. The RAW and JPEG WebAssembly modules come
from `@lumaforge/luma-native-artifacts`, which installs as a dependency.

## Install

```bash
npm install -g @lumaforge/lmfg-cli
lmfg version
```

Inside this repository the native modules are loaded from
`packages/luma-native-artifacts`, so populate it first: either
`LUMAFORGE_NATIVE_RUNTIME_MODE=prebuilt pnpm native:prepare`, which downloads
the published artifacts at that package's version, or `pnpm native:build`
followed by `pnpm native:artifacts:sync`. Then:

```bash
pnpm cli:build
node packages/lmfg-cli/bin/lmfg.mjs version
```

## Agent loop

```bash
lmfg session init --source DSC0042.ARW # → sess_…
lmfg inspect --session sess_…          # metadata, embedded preview, export capability
lmfg look inspect look.cube            # inspect contract candidates or the confirmed look ID
lmfg look ingest look.cube --contract contract.json
lmfg render sweep --session sess_… --plan sweep.json --contact-sheet --emit ndjson
lmfg compare sheet --session sess_… --iteration iter_0001 --layout 4x3
lmfg metrics compute --session sess_… --iteration iter_0001 --candidate cand_0007
lmfg render export --session sess_… --iteration iter_0001 --candidate cand_0007
lmfg manifest verify .lmfg/sessions/sess_…/exports/final.manifest.json
```

Every command prints exactly one JSON envelope on stdout:

```json
{ "schema": "lmfg.render.export.v1", "ok": true, "result": { "…": "…" } }
```

Failures use `lmfg.error.v1` with a stable `code`, `retryable`, and
`suggested_next_actions`. When cleanup after a failure fails too, the code,
message, `retryable`, and exit code stay the first failure's and
`details.cleanup_failures` lists each step that did not finish as
`{ step, code, errno? }` (`errno` for filesystem errors). The steps are
`abort_jpeg_encoder`, `dispose_jpeg_runtime`, `close_temp_file`, and
`remove_temp_file`; at most 8 are listed and `details.cleanup_failures_omitted`
counts the rest. Cleanup error messages
are not copied, because they can carry local paths. A listed
`remove_temp_file` means a `.tmp` file may remain next to the output. An
export or replay that succeeds after the engine retried a failed attempt lists
that attempt's failed cleanup the same way under its result's
`cleanup_failures` and `cleanup_failures_omitted`. `--emit ndjson` streams `lmfg.event.v1` lines
(`started`, `candidate.ready`, `artifact.ready`, `export.progress`, …) and ends
with a `completed` event that carries the result or error. Diagnostics go to
stderr; `--quiet` silences them.

## Commands

| Command                                                                                                    | Purpose                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `version`, `capabilities`, `schema list`, `schema show <id>`                                               | Introspection; schemas are JSON Schema draft 2020-12                                                                             |
| `session init --source <raw>`, `session status`, `session list`                                            | `.lmfg/` workspace sessions (full-file SHA-256 identity)                                                                         |
| `inspect [file]`                                                                                           | Probe a RAW (or the `--session` source)                                                                                          |
| `look inspect <file>`, `look ingest <file> [--contract <file>]`                                            | Inspect a CUBE, Camera Raw Look XMP or recipe document, or store its confirmed look and original bytes                           |
| `look show <look_sha256 or path>`, `look list`                                                             | Read look records, contracts, assumptions and SDR/HDR renditions                                                                 |
| `look compile <look> --target <panasonic-lumix-cube or adobe-rgbtable-xmp> [--target-option <name=value>]` | Compile an SDR camera or Camera Raw artifact and measure the decoded file                                                        |
| `look verify --artifact <file> [--look <id>] [--report <file>] [--format lumix-cube]`                      | Recognize the artifact's target from its bytes, re-measure it and compare its fidelity with the recorded report                  |
| `look fetch --url <url> --sha256 <hex> [--contract <file>] [--allow-network]`                              | Fetch verified source bytes and ingest their look                                                                                |
| `render preview --params`                                                                                  | One CPU preview (quick ≤ 2.5 MP or bounded HQ up to 12 MP)                                                                       |
| `render candidate --plan`, `render sweep --plan`                                                           | Multi-candidate iterations with per-candidate manifests, metrics, and tiles; `--concurrency <n\|auto>` renders on worker threads |
| `compare sheet --iteration --layout <cols>x<rows>`                                                         | Recompose contact sheets from stored tiles                                                                                       |
| `metrics compute --iteration --candidate`                                                                  | Luma/chroma statistics for a candidate                                                                                           |
| `metrics compare --iteration [--baseline <candidate>]`                                                     | Every candidate as signed deltas against a baseline candidate                                                                    |
| `metrics rank --iteration --objective <file\|json>`                                                        | Score candidates against an objective (`lmfg.objective.v1`) and rank them best-first                                             |
| `render export (--iteration --candidate \| --params)`                                                      | Full-resolution JPEG streamed to disk; refuses when reproducibility cannot be proven                                             |
| `render replay --manifest <file> [--source <raw>] [--lut <cube>]`                                          | Re-render a preview, candidate, or export manifest and report whether the output SHA-256 was reproduced                          |
| `manifest verify <file>`, `manifest show <file>`                                                           | Canonical-hash verification and display                                                                                          |

Global flags: `--workspace <dir>` (default `.lmfg`), `--session <id>`,
`--tier cpu|browser`, `--emit json|ndjson` (default `json`), `--quiet`,
`--dry-run`, `--yes`, `--timeout <ms>`, `--memory-profile desktop|low-memory`.
The CLI writes no ANSI color codes.

Environment: `LMFG_ALLOW_NETWORK=1` is equivalent to `--allow-network` for
`look fetch`. Nothing else reads the network.

Inline JSON: `--params-json`, `--plan-json`, and `--contract-json` accept the
same objects as their `--params`, `--plan`, and `--contract` file counterparts,
so hosts that hold parameters in memory (the MCP server) do not need temp
files. `--objective` for `metrics rank` takes a file or an inline object.

## Params, plans, sweeps, contracts

`lmfg schema show lmfg.params.v2` prints the authoritative schema. Example:

```json
{
  "exposure_ev": 0.3,
  "contrast": 15,
  "highlights": -20,
  "shadows": 10,
  "whites": 0,
  "blacks": 0,
  "temperature": 5,
  "tint": 0,
  "saturation": 0,
  "vibrance": 10,
  "intensity": 1,
  "selective_color": {
    "orange": { "hue": -6, "saturation": 12, "lightness": 0 }
  },
  "raw_render_exposure": "auto",
  "look": {
    "path": "looks/vlog-to-709.cube",
    "contract": {
      "role": "combined-look-output",
      "input_profile": "panasonic-vgamut-vlog",
      "output_gamut": "srgb-rec709",
      "output_transfer": "bt709",
      "output_range": "full"
    }
  }
}
```

A contract's `output_transfer` is a display encoding, a camera or ACES log,
or an HDR signal (`pq`, `hlg`); `linear` is refused. An HDR output is shown
on the BT.2100 reference display (1.0 at 203 cd/m², HLG at 1000 cd/m² with
system gamma 1.2), and the SDR export rolls that light off onto SDR white
with the ITU-R BT.2390 EETF, applied to the largest sRGB channel so colors
keep their hue. Light up to about 88 cd/m² is unchanged, and `intensity`
mixes the result with the edited scene in linear light.

A candidate plan (`lmfg.plan.v1`) lists explicit candidates; a sweep plan
(`lmfg.sweep.v1`) expands numeric axes into a cartesian product (max 64
candidates):

```json
{
  "base": {
    "look": {
      "path": "look.cube",
      "contract": { "role": "display-look", "input_profile": "display-srgb" }
    }
  },
  "axes": { "exposure_ev": [-0.5, 0, 0.5], "contrast": [0, 20] }
}
```

`selective_color` takes per-band HSL shifts for any of `red`, `orange`,
`yellow`, `green`, `aqua`, `blue`, `purple`, `magenta` (hue, saturation, and
lightness each -100..100, matching the app sliders); omitted bands stay
neutral.

`lmfg.params.v2` has no geometry field, so the CLI cannot author the app's
Transform (upright, perspective, rotation, aspect, scale, offset, or crop);
`render replay` reapplies a geometry an app export manifest recorded.

Use `"look": { "id": "<look_sha256>" }` to apply an ingested look. A file reference
in render params supplies both `path` and `contract`. For ingestion, confirmed
`LUMAFORGE_*` metadata can supply the contract. `look inspect` reports candidates
when a user choice is needed. `look ingest` exits 4 and includes the candidates
in the error details until a contract is confirmed. An explicitly unknown input
range resolves to full. Inspect, ingest and show report `input-range-assumed-full`
in `assumptions` alongside the effective contract.

`look inspect` and `look ingest` recognize a Camera Raw Look XMP under any
filename when its first 4 KiB contain an Adobe `xmpmeta` or `xapmeta` root,
or an RDF root with a Camera Raw namespace declaration. Detection supports
UTF-8, UTF-16 and UTF-32 in either byte order where applicable. Use
`--format adobe-xmp` for a longer XML preamble. The XMP file size limit is
7,961,156 bytes, allowing the largest supported RGBTable in UTF-32 plus
64 KiB for the wrapper and padding.
The RGBTable declares the input and output of a
full-range display look. A 1D table expands into three independent channel
curves on the 3D grid. The look runs at amount 1. Its provenance records
`authored_for: adobe-camera-raw` and `base_rendering: linear-clip-srgb`,
the display base LumaForge renders. `ProcessVersion` selects Camera Raw's base.
Ingest accepts profile metadata and `ConvertToGrayscale="False"`, reports
other grayscale values and unknown settings, and refuses gamut extension.

`look inspect` and `look ingest` validate the table before offering contract
candidates. An invalid table exits 2 with `look.parse_failed` and an action to
repair or replace the file.

`look ingest` preserves the first record for a look. Comments, whitespace
and title can change the file SHA-256 while retaining the same look SHA-256.
`stored_source_sha256` is the original byte digest in that record. Ingest
reports `same-source` after verifying the retained bytes. When those bytes
are missing or damaged, submitting the exact original restores the stored
source (`source.cube`, `source.xmp` for a Camera Raw profile or
`source.json` for a recipe) atomically and reports `repaired`. A byte-distinct submission reports
`different-source` and leaves the stored files as found. `look show` accepts
the look ID or the path to a shareable `look.json`.

`look fetch` checks the source cache by SHA-256 first. A verified hit works
offline. On a miss, downloads require `--allow-network` or
`LMFG_ALLOW_NETWORK=1` and are limited to 64 MiB. Requests and redirects
use HTTPS or loopback HTTP. The CUBE parser reads the verified bytes. A URL
basename ending in `.cube` supplies the filename for provenance and contract
hints. Other endpoints use `<source SHA-256>.cube`. The fetch result includes
the source cache path and the ingested look's ID and contract.

### Recipe documents

A recipe states a display look as color control points: each moves the
sRGB-encoded colors near its `source` toward its `target` and leaves the
rest. `look inspect` and
`look ingest` read a `.json` file, or any file with `--format recipe`, as a
`lumaforge.recipe.v1` document:

```json
{
  "schema": "lumaforge.recipe.v1",
  "title": "Warm skin",
  "size": 33,
  "control_points": [{ "source": [0.8, 0.6, 0.5], "target": [0.84, 0.6, 0.46] }]
}
```

`title` defaults to the file name without `.json`, and `size`, the grid the
look is baked at, to 33 (2–65). A recipe holds at most 256 points with every
channel within [0, 1]. Unknown members and out-of-range values exit 2 with
`look.parse_failed`, and `details.issues` names each member path. A
`.json` look record given to them exits 3 with `look.format_unsupported`
and points to `look show` and `look compile`. The schema
declares the `recipe-rbf` operator, version 1: each point's move fades to
nothing within a fixed radius of its source, the moves that reach a color
blend toward the nearest source, and a point given twice counts once, so
an isolated point reaches its target and nearby points share the colors
between them. A point's chroma change acts on each nearby color's own
chroma, so grays beside a saturated pick receive a share of its shift too
small to see; a gray pick tints the grays near it, and a near-gray pick
tints them in part. Its look identity records the size and the
control points rather than the baked table. The contract is the format's own,
display sRGB to display sRGB at full range, recorded as `format-rule`; a
supplied contract may restate it but not change it. Stored recipes render,
replay, compile and verify like any stored look. `look compile` also takes a
recipe path without a contract. A compile path is a look record when it
holds JSON declaring `lumaforge.look.v1`; any other path is a look source,
recognized as `look ingest` recognizes it. `look fetch` reads tables only.

### Panasonic LUMIX cubes

`look inspect`, `look ingest` and `look fetch` recognize a listed
`#LUMIXPHOTOSTYLE` setting on the line directly below TITLE. A misplaced,
repeated or unlisted setting yields `lumix-photo-style-invalid` and the
repair-or-replace action. For an untagged SDR camera LUT, pass
`--format lumix-cube`. VLOG supplies full-range V-Log/V-Gamut input, and
the user confirms the role and output. For example, re-ingest a compiled
artifact with its original role and an sRGB output declaration.

```sh
lmfg look ingest CARDLOOK.CUBE --contract-json '{"role":"technical-output","output_gamut":"srgb-rec709","output_transfer":"srgb","output_range":"full"}'
lmfg look compile <look_sha256> --target panasonic-lumix-cube --out <card-root>
lmfg look verify --artifact <artifact-path> --report <report-path>
```

Other Photo Style bases require an explicit display-look contract and record
`authored_for` as `panasonic-photo-style`. Untagged generic CUBE files keep
their ordinary metadata and candidates. The camera format supports 2–33
points per dimension. Reopening a stored file or replaying its manifest
uses its recorded source format. Tag detection applies to fresh files.

A record from another workspace must have its matching source beside it.
The compiler checks the pair and ingests it into the chosen workspace.
A CUBE path can supply its contract with `--contract` or `--contract-json`.
Verification and listing then work directly in the chosen store.

The compiler writes a VLOG-base LUT for the SDR rendition. At full strength a
matching full-range V-Log/V-Gamut to sRGB grid with the unit domain retains
its original nodes. It bakes other supported looks at 33³, including display
looks and the SDR rendering of PQ/HLG outputs. `--intensity` sets the baked
strength between 0 and 1 and defaults to 1. HDR-signal inputs are refused.

Every artifact is decoded and measured against the continuous sRGB reference.
Both layers sample the artifact at the V-Log/V-Gamut encoding of the same
scene point, including for display looks. Under ideal capture the two
layers agree up to coordinate-conversion rounding. The report retains
the worse of trilinear and tetrahedral interpolation.
`exact` requires a matching grid and passing measurements. `close` also
allows delivery. `approximate` needs `--accept-approximate`, and `refused`
produces only the report. For FAT32 card delivery, LUMIX filenames use one to
eight ASCII letters or digits followed by `.CUBE`. Reserved device names are
excluded. Each name is claimed for one artifact digest in the workspace,
ignoring ASCII letter case. `--out <directory>` delivers the accepted bytes
to the card root. It reuses a file when exactly one ASCII spelling matches,
the size matches, and reading the file confirms identical bytes. The returned
path preserves the spelling on the card. Other occupants, including files
that deny read access and filesystem aliases for non-ASCII names, keep their
names and delivery tries a hash suffix. Directory access failures and device
I/O errors stop delivery. The model assumes ideal capture. Chart agreement
on a LUMIX body remains unverified. [Panasonic LUT Library](https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html)

### Camera Raw profiles

`--target adobe-rgbtable-xmp` writes a Camera Raw Look profile: XMP with
one 3D RGB table, gamut clip, Amount bounds 0–2, `crs:Name` from the look
title and `crs:Group` `LumaForge`. The bytes depend only on the table and
the title. A `.xmp` path can be compiled directly; its table space is its
contract.

- **Display looks** measure under `acr-rgbtable-display` (spec). The model
  evaluates the table as the DNG SDK does (matrix, clip, gamma encode,
  tetrahedral interpolation) on the display image the look reads in
  LumaForge.
- **Copy path.** At full strength, a display look keeps its own nodes and
  table space when:
  - its input and output are one signal an RGB table can name;
  - its range is full;
  - every node lies in [0, 1];
  - its grid fits the limit.
    Only 16-bit quantization changes the nodes, so it can measure `exact`.
- **Other display looks** are computed at the grid limit and carry
  `resampled-<n>-to-<grid>`. LumaForge compresses a display look's input in
  the look's own encoding, so the table uses the space the look's input
  names (for example Display P3) when an RGB table can name it. Otherwise
  it uses sRGB.
- **Other roles** (camera log, scene-linear, or display input read as scene
  light) measure under `acr-base-naive-v1` (unverified) in a
  ProPhoto/gamma 1.8 table. Camera Raw renders its own base before the
  table, so these looks have no encoding layer and score at most `close`.
  Highlights above display white are lost by construction, so most of
  them measure `approximate` or `refused`.
- **HDR-signal inputs** are refused.
- **Grid limit.** `--target-option grid=64` raises the limit from 32, the
  largest table the DNG SDK reads, to 64. A table above 32 divisions carries
  `requires-camera-raw-18.7`.
- **Amount.** Camera Raw's Amount slider equals LumaForge's strength only for
  a display look in an sRGB table. Every other compile carries
  `amount-differs-from-strength`.

`--out <folder>` delivers `<title>.xmp`, the title's ASCII letters and
digits, to the folder, for example Camera Raw's Settings folder, and
creates the folder when it is missing. The file is hard-linked from a
flushed temporary file, so it never appears partially written, and delivery
never replaces a file.

- A file with the same bytes is reused.
- A different file under that name returns `compile.out_conflict` (exit 8),
  with the stored report path, and stays untouched.
- A filesystem without hard links, such as FAT32 or exFAT, returns
  `args.invalid`.

Agreement with Camera Raw itself is unverified.

`look show` and `look list` include the accepted reports for each compiled
artifact, for every target. Each measurement is stored immutably under its report SHA-256.
Several looks or strengths can produce identical artifact bytes. Denials
return their report path in the error details. LUMIX delivery chooses a card
name after measuring the bytes, so a filename collision leaves the report hash
stable. The writer normalizes the look title to printable Basic Latin,
removes title delimiters and directive markers, and fits the quoted
`TITLE` line into the CUBE format’s 250-byte limit.

`look verify` returns a `results` entry with `recorded_report_sha256`,
the fresh report and its comparison for each matching accepted measurement.
Automatic verification opens only the artifact’s associated reports, restricted
to the requested look when one is supplied. `--report` selects a single report,
including a denied measurement.
`look verify` selects the target from the artifact's bytes. Bytes that no
single target recognizes return `look.format_unsupported`, unless one of
these names the target to decode them as:

- a workspace store path;
- a claimed card name;
- an explicit cube `--format`.

A codec failure returns `verify.mismatch` with the codec's issue and the
repair action.
For a LUMIX card file, verification checks a workspace-assigned card name
against its claimed digest first. A basename the writer cannot claim uses the file’s byte digest.
A swap of assigned files returns `verify.mismatch` with the expected and actual
SHA-256. An explicit `--look` selects its own accepted reports for the
artifact. If it has none, the command measures it afresh. Use `--format lumix-cube` for an untagged camera file. A fresh
measurement has a null recorded digest and comparison. It compares the decoded
grid and each node with the look: float32 values for a cube, and the look's
nodes quantized to 16 bits for an RGB table. A difference withholds `exact`
and adds `nodes-differ-from-look`. A recorded compile can also identify a
resampling step. Verification checks
identities and reproduces the statistics within 0.02 ΔE00. It reports
`borderline` at a threshold and `verify.mismatch` for changed artifact bytes.

## Sweeps at scale

`render candidate` and `render sweep` decode the RAW once and render every
candidate on `node:worker_threads` (`--concurrency auto` keeps one core free
and caps at 8; `--memory-profile low-memory` stays serial unless a number is
given); `render preview` renders its frame the same way at `auto`. The
workers start while the frame decodes. They split each candidate into row
bands read from the decoded frame in shared memory, and one of them encodes
the candidate with its own JPEG runtime, so outputs are byte-identical to a
serial run: the candidate `sha256`, manifest fingerprints, and metrics do not
change with concurrency, only `policy.concurrency` and the wall time do. On a 16-core machine a
64-candidate sweep drops from about 36 s to about 6 s.

`render export` and `render replay` read a full-resolution export on one
RAW session and color its strips on worker threads at the same `auto`. The
session is opened on a RAW worker thread of the export's own, which only
reads processed windows, so the RAW is unpacked once; its export capability
is probed on another session meanwhile. Each strip worker runs the engine's
own strip code over windows it reads from that session straight through a
port of the RAW worker, which transfers their pixels and serves waiting
reads in strip order, while the main thread encodes the JPEG in strip
order. A window is the same pixels whichever thread asks for it, so the
file is byte-identical to a one-session export: only `policy.concurrency`
and the wall time change. `--memory-profile low-memory` reads and colors
every strip on one session. On a 16-thread machine a 12 MP export takes
about 0.9 s, 1.3 s with a 33³ LUT, and peaks at about 750 MB RSS, where a
RAW session per worker took 1.1 s and 1.1 GB; a 50 MP export peaks at about
1.4 GB instead of 2.6 GB. With `--hdr` a worker thread of its own encodes
the gain map, with the code the main thread runs without workers, while the
main thread encodes the primary, so the file is the same bytes: a 12 MP
`--hdr` export takes about 1.0 s.

`render export` streams JPEG chunks straight into `<name>.jpg.<pid>.<rand>.tmp`,
inserts the EXIF segment and computes the SHA-256 on the way, validates the
temp file (SOI to EOI), and renames it into place only after the export
manifest has been built and verified; an existing export at that path is
never touched before then, and the process never holds the full JPEG in
memory. Results report `resource.max_rss_bytes` (peak RSS of the
CLI process) so agents can budget large files.

`render export --hdr` also writes an ISO 21496-1 gain map, so HDR displays
show highlights above SDR white while every other viewer shows the SDR
export. The primary image is the SDR export: the same scan data, plus an
sRGB ICC profile, the ISO 21496-1 version, and the MPF index that points at
the gain map stored after it. The HDR rendition is the light the look
renders in linear BT.2020, with 1.0 at 203 cd/m² and a nominal peak of 1000 nits.
The gain map is full resolution, three channels, JPEG quality 98. Without a LUT
that light is the edited scene. A `scene-creative` LUT whose output is a
camera or ACES log encoding maps scene light to scene light, so its output,
decoded and mixed with the edited scene by `intensity`, is the rendition. A
LUT whose output is PQ or HLG gives display light through the BT.2100
reference display (HLG at 1000 cd/m², system gamma 1.2), mixed the same way.
Before opening a RAW session, `render export --hdr` returns exit 8 for an SDR
display output (`details.reason` is `lut-display-output`) or a log output with
a role other than `scene-creative` (`lut-log-output-role`). This refusal applies
only to full-resolution HDR export. Omit `--hdr` for the ordinary SDR export.
An otherwise-ready HQ preview export in the browser remains available.
The result reports `hdr_gain_map`, and the export manifest records
`output.hdr_gain_map`. The writer streams the primary as usual with a
placeholder for the segments it can only size at the end, appends the gain
map, writes the segments in place, then verifies the layout and hashes the
file by reading it back.

## Candidate evaluation

`metrics compare --iteration iter_0001 --baseline cand_0001` returns, for every
candidate, `{ baseline, value, delta }` for each scalar metric (`luma.mean`,
`luma.p1`, `luma.p50`, `luma.p99`, `luma.clipped_highlight_ratio`,
`luma.clipped_shadow_ratio`, `chroma.mean_saturation`, `chroma.colorfulness`).

`metrics rank --iteration iter_0001 --objective '{...}'` scores candidates
with an `lmfg.objective.v1` object: one term per metric, either `{ "target": x }`
or `{ "min": a, "max": b }`, with an optional `weight` (default 1). The
penalty per term is `weight × |value − target|` or `weight × distance outside
[min, max]`; the total is the score, lower ranks first, and ties break on the
candidate id. The result lists per-term contributions so an agent can see why
a candidate won.

```json
{
  "luma.mean": { "target": 0.45, "weight": 2 },
  "luma.clipped_highlight_ratio": { "max": 0.01 }
}
```

## MCP server

`@lumaforge/lmfg-mcp` serves `lmfg` over stdio (`lmfg-mcp --cwd <dir>`): one
MCP tool per command, plus two MCP-only tools that read images the CLI already
wrote (`lmfg_image_read` for previews, candidates, and contact sheets;
`lmfg_export_detail` for a 1:1 region of a full-resolution export). See
`packages/lmfg-mcp/README.md`.

## Workspace layout

```
.lmfg/sessions/sess_<timestamp>_<id>/
  session.json
  source/{source.identity.json, inspect.json, embedded-preview.jpg}
  previews/prev_0001.jpg, prev_0001.manifest.json
  iterations/iter_0001/{plan.json, events.ndjson, contact-sheet.jpg, contact-sheet.map.json}
  iterations/iter_0001/candidates/cand_0001/{preview.jpg, manifest.json, metrics.json, params.json, tile.rgba, tile.json}
  exports/final.jpg, final.manifest.json
  exports/details/          (written by lmfg-mcp's lmfg_export_detail)
  replays/<manifest-sha256 prefix or --name>/{output.jpg, manifest.json}
.lmfg/replays/<manifest-sha256 prefix or --name>/{output.jpg, manifest.json}   (replay without --session)
.lmfg/looks/<look_sha256>/look.json
.lmfg/looks/<look_sha256>/source.cube   (source.xmp for a Camera Raw profile, source.json for a recipe)
.lmfg/compiled/panasonic-lumix-cube/names/<uppercase card filename>/sha256
.lmfg/looks/<look_sha256>/compiled/<target>/<artifact_sha256>.<CUBE or xmp>
.lmfg/looks/<look_sha256>/compiled/<target>/reports/<report_sha256>/fidelity.json
.lmfg/looks/<look_sha256>/compiled/<target>/<artifact_sha256>.accepted/<report_sha256>.<delivered filename>
.lmfg/sources/<sha256>.cube
```

Workspace artifacts and reports are published by atomic rename. Card delivery
holds an exclusive lock while it flushes a temporary file and renames it to
the camera filename. A retry takes over a lock when the recorded hostname
matches and its PID is confirmed dead. On Linux
the boot ID and PID namespace inode must also be known and match. The same
rule governs cleanup of unpublished lock directories. A published lock with
an unverifiable owner keeps the card. After the bounded wait, `compile.card_busy`
gives the lock directory and the recorded owner. If the card moved after a crash,
confirm that no delivery is running on the recorded host, remove the named
lock directory, and retry.

The package entry exports this layout as a contract for hosts that read the
workspace (the MCP server does): `resolveWorkspaceRoot`,
`DEFAULT_WORKSPACE_DIRNAME`, `workspacePaths`, `toFileUri`, the portable
path-segment rule (`isPortablePathSegment`, `assertPortablePathSegment`), and
the record schemas for `session.json` (`SessionRecordSchema`), iteration
`plan.json` (`IterationRecordSchema`), and contact-sheet maps
(`ContactSheetMapSchema`).

`workspacePaths` applies the portable path-segment rule to every identifier
or basename it joins into a path: session, iteration, candidate, preview,
export, contact-sheet, and replay names and look and source hashes. A portable
segment is non-empty, is not `.` or `..`, and has no `/`, `\`, `<`, `>`, `:`,
`"`, `|`, `?`, `*`, control character, trailing dot or space, or Windows
device name (`con`, `nul`, `com1`, `lpt1`, and so on, with or without an
extension). A value that fails it is refused with `args.invalid` (exit 2).
`IterationRecordSchema` and `ContactSheetMapSchema` hold the iteration,
session, and candidate identifiers a stored record names to the same rule.

## Manifests and reproducibility

Every preview, candidate, export, and replay writes a `RenderManifest` v2 sealed with
`manifest_sha256` (SHA-256 of the canonical JSON without that field). It
records the source RAW SHA-256, the look identity and provenance, the
color-graph descriptor, user params, the resolved raw-render exposure,
policy, and runtime versions including the native artifact build id. The
descriptor fingerprints declared step parameters, operators, literal
constants and the LUT table digest. Each executor computes its exposure
multipliers, color-balance gains, contrast factor and gamut matrices.
The `look` block is null for a plain render. Otherwise, `look.look_sha256`
hashes the effective input and output contracts, role, table size, domain,
encoding and little-endian float32 table digest. Files with different
comments or titles can produce the same look. A file source records its
CUBE basename and byte SHA-256. A catalog source records the entry URL,
entry ID and version, license, asset SHA-256, and the catalog URL or null
for an entry opened directly.

`render export --candidate` reuses the candidate's exposure
and sets `parent_manifest_sha256` so the chain preview → candidate → export can
be audited with `manifest verify`.

`manifest verify`, `manifest show`, `render export --candidate`,
`render replay`, and `metrics rank` read a manifest through the render-engine
`parseRenderManifest`. It verifies `manifest_sha256` over the complete file,
checks the v2 structure and rebuilds the look hash from descriptor v4.
The effective contract must match the graph steps. A table must declare a
supported grid, domain and sample count. A recipe must declare its operator
version, grid and control points within [0, 1]. A correctly sealed manifest
the current writers would not produce is refused with `manifest.invalid`
(exit 1), each issue naming its field path. That covers malformed values and
every executable field an earlier writer recorded differently or left out.
The reader requires color-graph descriptor version 4, complete `tone_curve`,
`color_balance` and `saturation` records, and explicit `intensity`,
`raw_render_exposure_ev` and `raw_render_exposure_source`. Version 1 manifests are refused by verify, show, replay,
and candidate export. Render the source again to produce a v2 manifest.

`manifest verify` reports two checks separately. `structural_valid` is the
seal over the whole file and the full v2 structure. `geometry_executable` says
whether the recorded geometry and output dimensions describe an export the
engine can produce: the recorded geometry must plan, from the recorded source
frame, to its recorded output, and the recorded output must be that frame (the
source frame when there is no geometry); a preview or candidate that records a
geometry is unexecutable. It is null when the manifest is not structurally
valid, or is a preview or candidate without a geometry. When it is false,
`geometry_refusal` carries the typed reason (`non-export-geometry`,
`unplannable-geometry`, `geometry-output-mismatch`, or `output-mismatch`).
`valid` is true only when the manifest is structurally valid and its geometry
is not unexecutable; otherwise the command fails with `manifest.invalid`
(exit 1) and the same result in the error details.

Export fails closed (exit 8) when the source bytes changed, the LUT file
changed, the JPEG stream is incomplete, or the manifest fails
self-verification. Unsupported RAWs exit 3; incomplete LUT contracts exit 4.

`render replay --manifest` uses the recorded params, effective look contract,
RAW render exposure, decode budget (`policy.max_pixels`), JPEG quality and
HDR gain-map option. It reads the RAW from `--source` or `--session` and the
look from its workspace record or the source cache keyed by the recorded byte hash.
Replay checks available implicit sources until it finds bytes that match both
the recorded byte digest and the look identity. `skipped_look_sources`
identifies each stale or damaged candidate encountered, with its location,
path and error. An explicit `--lut` selects a single source to verify.
Before decoding, it rebuilds the look and graph and verifies `look_sha256`
and the graph fingerprint. A mismatch exits 8 with `replay.mismatch`. Replay
requires the recorded `luma_raw_runtime` version and native `build_id` and
`variant` to be known and match the installed runtime. Use `--memory-profile`
to select the recorded variant. A RAW byte-hash mismatch, or an equivalent
look available only through different bytes, exits 6. The latter reports
`same-look-different-source`. A successful replay reports
`look_source_reproduced: true` for a look and `reproduced: true` after checking the output dimensions and SHA-256.
A replay that does not reproduce the recorded dimensions and
SHA-256 publishes nothing (exit 8, `replay.mismatch`, with both hashes in the
error details, and `cleanup_failures` when the provisional file could not be
removed), and an existing replay at its path keeps its bytes. Output lands in
`replays/<first 12 hex of the manifest sha256>/` (or `--name <basename>`),
under the session with `--session` and under the workspace root without it;
an existing replay is not overwritten without `--yes`. The replay writes its
own manifest with `parent_manifest_sha256` pointing at the replayed manifest.

The browser app seals the same `RenderManifest` for every completed
full-resolution export ("Manifest" next to Download on desktop and mobile).
`lmfg manifest verify` accepts those files; `render replay` re-renders them
when the source RAW and LUT file are available and reports whether the bytes
were reproduced. An export that records a Transform geometry
(`render_params.geometry`) replays with that geometry: before decoding, the
recorded matrix must plan, from the recorded source frame, to the recorded
geometry output and output dimensions (exit 2 for a geometry that folds the
frame or retains too little of it, exit 8 for a size disagreement), and the
decoded frame must match the recorded source frame before any pixels are read.
The replay manifest records the same geometry. A preview or candidate manifest
that records a geometry is refused (exit 2).

## Exit codes

| Code | Meaning                                                                                        |
| ---- | ---------------------------------------------------------------------------------------------- |
| 0    | success                                                                                        |
| 1    | generic failure (including `manifest.invalid`)                                                 |
| 2    | invalid arguments / schema validation / missing files                                          |
| 3    | unsupported RAW, compile target, capability, or tier                                           |
| 4    | incomplete or invalid LUT contract                                                             |
| 5    | permission denied / network not allowed                                                        |
| 6    | fetch or hash verification failed                                                              |
| 7    | render failed                                                                                  |
| 8    | export or compile refused, approximate compile without opt-in, replay or verification mismatch |
| 9    | cancelled / timed out                                                                          |
| 10   | internal bug                                                                                   |

## Releasing

Releases run in CI, never from a workstation: the `Release` workflow
(`.github/workflows/release.yml`) builds the RAW and JPEG native runtimes
from their pinned sources, places them in `@lumaforge/luma-native-artifacts`,
builds and tests every package against them, and then runs
`scripts/release/release.mjs`, which:

- plans the release: every public package in dependency order, each version
  npm lacks to be published, and a refusal while any `CHANGELOG.md` has
  entries under `## Unreleased`, a new version lacks its dated
  `## <version> - YYYY-MM-DD` heading, or a `package.json` does not name
  this repository and its directory (npm checks provenance against it);
- packs each new version (`workspace:*` ranges become exact versions),
  installs those tarballs with the versions npm already holds in a scratch
  project, as a consumer gets them, checks that every file each manifest
  points at is there, and runs the installed `lmfg` on the public RAW
  fixture and the installed `lmfg-mcp`;
- with `publish`, uploads each new version from its tested tarball with
  provenance (`latest`, or `next` for a prerelease) and reads its integrity
  back from npm; a rerun uploads only what is still missing.

A release goes in this order:

1. On a branch, a release commit sets each changed package's version and
   turns its `## Unreleased` heading into the dated version heading.
2. Dispatch `Release` on that branch without `publish`; it must pass.
3. Dispatch it again with `publish`. npm trusted publishing authorizes the
   upload, so each package must name this repository's `release.yml` as its
   trusted publisher on npmjs.com.
4. Run `Build` on the release commit (its prebuilt jobs fetch the new
   `@lumaforge/luma-native-artifacts` version, which exists only now), then
   merge it.
