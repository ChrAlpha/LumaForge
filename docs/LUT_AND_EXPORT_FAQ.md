<div align="right"><strong>🇬🇧English</strong> | <strong><a href="./LUT_AND_EXPORT_FAQ_zh.md">🇨🇳中文</a></strong></div>

# LUT and Export FAQ

This page explains the choices that most often confuse hobbyist RAW users:
which LUT contract to pick, why export can be unavailable, and what browser
support to expect.

## What Is A LUT Contract?

A `.cube` LUT is a table of color changes. It usually assumes a specific kind of
input image, such as display Rec.709, ARRI LogC, Sony S-Log, or another camera
log profile.

The contract tells LumaForge two things:

- Input: what kind of image the LUT expects.
- Output: what kind of image the LUT produces.

Without that information, the same LUT can look flat, too contrasty, too
saturated, or simply wrong.

## Which Contract Should I Pick?

A LUT from an online catalog, such as the default LumaForge Profiles catalog,
declares its contract in the catalog entry, which LumaForge reads when you pick
that LUT. If the entry's contract cannot be read, LumaForge reports an issue for
that entry and the LUT does not come with a trusted contract; treat it like one
of your own `.cube` files. The question below is about those files.

Use the LUT's name, download page, or folder name first. LUT packs often include
clues such as `Rec709`, `sRGB`, `LogC`, `SLog3`, `FLog`, `CLog`, `VLog`, or
`REDLog3G10`.

If the LUT is marketed for finished video, stills, Instagram, or general photo
editing, it is often a display-style Rec.709/sRGB LUT.

If the LUT is marketed for a camera brand or log profile, choose that profile
family. For example:

| LUT clue                    | Try this input family      |
| --------------------------- | -------------------------- |
| `Rec709`, `sRGB`, display   | Rec.709 / sRGB-style input |
| `LogC`, `ARRI`              | ARRI LogC                  |
| `SLog`, `SLog3`, `Sony`     | Sony S-Log                 |
| `FLog`, `F-Log`, `Fujifilm` | Fujifilm F-Log             |
| `CLog`, `Canon Log`         | Canon Log                  |
| `N-Log`, `Nikon`            | Nikon N-Log                |
| `V-Log`, `Panasonic`        | Panasonic V-Log            |
| `REDLog3G10`, `RED`         | RED Log3G10                |
| `HLG`, `PQ`, `Rec2100`      | Rec.2100 HLG or PQ         |

A LUT may also output an HDR signal (PQ or HLG, for example `SLog3_to_HLG`).
LumaForge shows that signal the way BT.2100 defines it on a 1000-nit reference
display (HLG with its system gamma of 1.2), with the 203-nit reference white
as SDR white. The JPEG is SDR, so LumaForge rolls the highlights off with the
ITU-R BT.2390 tone curve: light up to about 88 nits is unchanged, reference
white lands a little below SDR white (about 78% of it in linear light), and
1000 nits reaches SDR white. The curve scales all three channels together, so
a bright color keeps its hue instead of drifting toward yellow or white. PQ
light above 1000 nits clips there.

When two choices both seem possible, compare skin tones, skies, neutral walls,
and deep shadows. The better contract usually looks normal before you start
adding extra corrections.

## Why Does A Wrong Contract Look So Bad?

Creative LUTs are not universal filters. A LUT designed for flat camera log
footage expects different brightness and color encoding than a LUT designed for
a normal display image.

Applying the wrong contract can cause:

- crushed or gray shadows;
- clipped highlights;
- oversaturated reds and blues;
- green or magenta skin;
- a flat result that needs too much correction.

LumaForge exposes the contract because hiding it would make the result less
trustworthy.

## Why Is Export Disabled?

Preview and export have different jobs. Preview should become visible quickly.
Export must rebuild the full-resolution JPEG through the supported color path.

Export may be disabled when:

- the RAW file cannot expose the processed-window facts needed for safe export;
- the browser does not have enough capability or memory for the file;
- the selected LUT contract is incomplete or unsupported;
- the export worker cannot prove that it can reproduce the previewed graph;
- a Transform is still preparing on the preview, leaves too little usable
  image, or cannot be reproduced at full resolution.
- the requested full-resolution HDR export uses a LUT with an SDR display
  output, or a log output with a role other than scene-creative.

This is a guardrail. LumaForge should not silently save a lower-quality preview
or change the color path just to make a download button appear.

An HQ preview JPEG, where it is offered, is labeled as an HQ preview, is made
from the preview at no more than 12 megapixels, and never includes a Transform.
It is not a replacement for the full-resolution export.

## Can LumaForge Export HDR?

Yes, as a gain map on the full-resolution JPEG. The JPEG itself stays the SDR
picture every viewer shows: its image data is byte for byte what a plain
export writes, and only metadata is added to it. Next to it, LumaForge stores an ISO 21496-1 gain map from that SDR picture to an HDR
one, which a viewer on an HDR screen can apply.

The HDR picture follows the BT.2100 conventions for HDR stills: BT.2020
primaries, SDR white placed at the 203-nit reference white, and a nominal
peak of 1000 nits. It is rendered from the scene the look produces: the
adjusted scene without a LUT; with a creative LUT whose output is camera log,
that LUT's output decoded back to scene light and mixed in at the look
strength; with a LUT whose output is PQ or HLG, that signal's light on the
reference display, mixed in the same way, while the SDR JPEG carries the
same light rolled off as described above. Rec.709 and sRGB outputs have no
HDR rendition. For log outputs, only the scene-creative role defines one. These restrictions
apply only to full-resolution HDR export. Turn off the gain map for a
full-resolution SDR JPEG. An otherwise-ready HQ preview JPEG remains available.

You do not need an HDR screen to make one. On an HDR screen in a browser
with WebGPU, the preview can show the HDR picture; on any screen, it can show
which parts rise above SDR white, or the whole HDR picture stopped down to
fit SDR. To see the file as viewers will, open it on an HDR screen in a
viewer that reads gain maps.

## Can An Interrupted Export Be Resumed?

No. If an export of a file was interrupted, for example because the tab closed
or the device ran out of memory, loading the same file again in the same
browser can show a note in the export panel, and the next export you start
uses a safer setting. That export starts from the beginning. LumaForge does not
resume a partial file, does not ask you to reselect the source, and never
exports on its own.

## Does LumaForge Upload My Photo?

No. The selected RAW file is processed in the browser. The normal workflow does
not require an account, cloud upload, native helper, license activation, or local
daemon.

A full-resolution JPEG may be written to the browser's private storage for this
site while you deliver it. LumaForge removes it when you export again, reset,
replace the file, or leave the lab. A file left behind by a tab that closed is
normally removed by a later export in another visit, and never while that tab
is still open.

## Which Browser Should I Use?

Use a modern desktop browser with WebGPU for the best baseline. Large RAW files
can stress browser memory, especially on mobile devices.

Without WebGPU the preview runs on a slower CPU path with no split view.
Full-resolution export does not use WebGPU, so it can still run when the file
and the browser's memory allow it.

Mobile browsers are useful for experimentation and lighter files, but they are
not the strongest target for large full-resolution RAW export.

## Is This A Lightroom Or DaVinci Replacement?

No. LumaForge is intentionally narrower. It is for finishing one RAW photo with a
look or LUT and exporting a JPEG when the path is safe.

Use a full editor when you need catalogs, batch processing, masking, denoise,
lens correction, node graphs, or detailed professional grading controls.

## What Should I Do When A File Fails?

Try this order:

1. Use a modern desktop browser.
2. Try a smaller RAW from the same camera.
3. Try a catalog LUT, or no LUT, instead of a custom LUT.
4. If a custom LUT is required, confirm the contract from the LUT pack.
5. Reset Transform if export reports that it cannot reproduce it.
6. Keep the unsupported file as a compatibility case rather than forcing export.
