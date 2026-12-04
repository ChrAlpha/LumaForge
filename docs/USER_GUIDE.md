<div align="right"><strong>🇬🇧English</strong> | <strong><a href="./USER_GUIDE_zh.md">🇨🇳中文</a></strong></div>

# RAW Lab Guide

This guide covers the normal LumaForge flow:

```text
single RAW file -> preview -> look -> compare -> JPEG export
```

and what you can do with a look you keep:

```text
keep a look -> compile it for a LUMIX camera or Camera Raw -> verify a file against it
```

You do not need to understand every color-management term before using the app.
The important rule is simple: choose the look you want, and let LumaForge hold
export until it can reproduce that look through the full-resolution path.

## 1. Open The RAW Lab

Open `/raw` in a modern browser. A desktop browser with WebGPU is the supported
baseline. Mobile browsers may work for some files, but large RAW files and
browser memory limits can make them less reliable.

Your photo stays on your device. LumaForge does not require an account, cloud
upload, native helper, license manager, or local daemon.

## 2. Load One RAW File

Drop a RAW file into the lab or use the file picker; on a phone, Open RAW in
the top bar picks one. LumaForge is built around a single-photo workflow, so
start with one source file rather than a folder or batch.

Until a RAW is open, the lab shows a reference scene, a real photograph that
ships with it, with the active look on it, on a computer and a phone alike.
Its caption names the camera and where the photograph comes from. Where a
split is available, the scene without the look is split against the scene
with the look at the strength you set: on a computer through Compare, on a
phone through the compare lens. You can try, keep, compile and compare looks there
before you pick a photo.

Supported files depend on what the browser runtime can inspect and decode.
Common camera RAW extensions such as `.arw`, `.nef`, `.raf`, `.rw2`, `.orf`,
`.dng`, `.cr2`, `.cr3`, `.pef`, and `.srw` are expected to be useful, but not
every camera layout exposes the facts needed for safe export.

## 3. Wait For A Useful Preview

The first visible image may come from an embedded or quick preview. LumaForge can
then replace it with a higher-quality preview when the browser and file allow
it.

Preview is for interaction and comparison. Export is separate: the final JPEG is
built through the full-resolution worker path when that path is ready.

## 4. Choose A Look

A look is a `.cube` LUT (a LUMIX Photo Style cube included), a Camera Raw
`.xmp` profile or a LumaForge `.json` recipe, applied at the strength you pick.
Strength runs from 0 to 100%, with Light (40%), Standard (70%) and Strong
(100%) marked on its row; a look from a new source starts at Standard. You can
also use no look and finish the photo with tone and color alone.

The look belongs to the lab, not to one photo: opening another RAW, a reset,
and coming back to `/raw` keep it.

LUTs from an online catalog, such as the default LumaForge Profiles catalog,
arrive with the contract their catalog entry declares, so you do not have to
choose one. If an entry's contract cannot be read, LumaForge reports an issue
for it when you pick it, and you choose that LUT's contract as for your own
file. To use another catalog, paste its URL into Online LUT source URL under
Catalogs and choose Add LUT source; sources load over https (http only from
localhost, for local development).

For your own `.cube` LUT, add the file and choose the input and output contract
if LumaForge asks for it. The contract tells the app what kind of image the LUT
expects and what kind of image it produces. A Camera Raw profile and a recipe
declare their own contract, so they never ask.

Good defaults:

- If the LUT is described as a Rec.709 or sRGB creative LUT, start with a display
  Rec.709/sRGB-style contract.
- If the LUT was made for a camera log profile, choose that camera log input
  family, such as ARRI LogC, Sony S-Log, Fujifilm F-Log, Canon Log, Nikon N-Log,
  Panasonic V-Log, or RED Log3G10.
- If the LUT expects an HDR video signal, choose Rec.2100 HLG or PQ as its
  input. If it outputs one (for example `SLog3_to_HLG`), choose Rec.2100 HLG
  or PQ as its output: the JPEG then shows the LUT's highlights rolled off
  smoothly onto SDR white, and midtones up to about 88 nits stay as the LUT
  made them.
- If you are unsure, preview the result and prefer the contract that keeps skin,
  skies, shadows, and highlights plausible. Avoid contracts that produce crushed
  blacks, neon colors, or washed-out contrast unless that is the intended look.

See [LUT and Export FAQ](./LUT_AND_EXPORT_FAQ.md) for more examples.

## 5. Keep Looks In Your Library

The looks you keep stay in this browser's look library, each with its contract
and its original file, so a file you add again opens with the contract you
chose. If the browser cannot keep looks, the library says so, and a look you
add lasts for this visit.

On a computer, the library is Looks, beside the photo on a wide window or as
the first card of the tool rail on a narrower one. Drop a look file on Add
.cube, .xmp or recipe, or click it to pick one; the catalogs sit under the
list. A file whose contract is known is kept as you add it. A file that waits
for a contract, a catalog entry, and any contract you try on a look are only
tried: they draw on the photo, or on the reference scene before you open one,
and nothing is stored until you choose Keep. Keeping a changed contract
replaces the look you opened, unless files were compiled from it: then that
look stays beside the new one. If the library already holds the same look
under another name, Keep changes nothing and tells you which look it is kept
as. Two looks with the same title each show the first twelve characters of
their Look SHA-256 in the list, as their Look cards do.

The Look card shows where the active look stands (Kept, Not kept, Changed),
its source, its Look SHA-256, its renditions (SDR, or SDR and HDR), its
contract with Change LUT contract where the format allows another, and the
Strength row. Its actions:

- Keep, or Keep changes, stores the look as it stands.
- Export source and contract, for a kept look, downloads its untouched source
  plus a contract file, which `lmfg look ingest <source> --contract <file>`
  reads back to the same look.
- Remove from your looks deletes it from the library and leaves it on the
  page, Not kept.
- Clear takes the look off the page.

Choose a look under Looks to apply it again later. A look this build cannot
read is listed as Unreadable look, which you can remove; a look a newer
LumaForge kept is listed as needing a newer LumaForge and left alone.

On a phone the same rules hold, before a photo too. The Look strip lists the
looks you keep beside the catalogs, with Import look and New recipe at its
end, and the line under it offers Keep once the look on the photo has its
contract and is not kept yet, while this browser can keep looks. Looks, at the
end of that line, lists the looks you keep and the catalogs, where you can
add a catalog URL. Tap the look on the photo in the strip for its page: where
it stands, its source and identity, Change LUT contract, Keep, Export source
and contract, Remove from your looks and Clear, and under them Compile and
Verify.

Online LUT catalogs are requested only when a view that lists them opens, such
as a catalog source under Looks on a computer, or the Look strip or Looks
sheet on a phone. The Look strip is on a phone's first screen, so there its
catalogs load as the lab opens. A shared `?luts=` link loads the catalog it
names right away. A catalog that fails to load waits until you choose Retry or
refresh it with its Refresh button.

While an export runs or holds the preview, looks cannot change: the library,
the catalogs, the contract, these actions, Compile and Verify are disabled,
and the Look card says why.

## 6. Author A Recipe

A recipe moves chosen colors: each point pulls the colors near the color you
picked toward the color you set, and leaves the rest alone. On a computer,
choose New recipe under Add .cube, .xmp or recipe; on a phone, New recipe at
the end of the Look strip. A new recipe starts empty, at full strength, and
Not kept.

On a computer, the Recipe section sits on the Look card. On a phone, Edit
recipe in the line under the strip opens it in place of the strip. Type a
Name, then choose Pick from photo and click the photo (on a phone, tap it). A
point is added whose target starts at the color the look receives there, and
it is selected. On a computer you can also move the point with the arrow keys
(Shift moves it further) and press Enter, and Escape cancels; on a phone,
Cancel pick ends it.

Each point shows the picked color beside what it becomes. Set the selected
point's target with the Lightness, Chroma and Hue rows (OKLCH). A target
outside sRGB keeps its lightness and hue at the largest chroma sRGB holds.

Pick from photo needs an open RAW. It is off while a Transform is applied, or
once the recipe holds 256 points, and it says why. Every edit shows at once
and stays a trial until you choose Keep; an edited kept recipe stands Changed
until Keep changes replaces it. A kept recipe exports as the `.json` recipe
file `lmfg` reads.

## 7. Compare Before Export

Use compare mode to check the original and processed result. This is especially
useful for strong LUTs, because a look that feels good at first can push skin
tones, skies, or shadow detail too far.

On a phone, tap the round compare lens on the photo to turn the split on or
off, and hold it to see the original until you let go.

Without WebGPU, the slower CPU preview has no split. Switch between the
original and the processed photo instead: with the Processed and Original
buttons under the photo on desktop, or by tapping the compare lens on a phone.

## 8. Adjust And Transform

Adjust holds tone, color (temperature, tint, saturation, and vibrance), and
HSL controls. Transform straightens and reframes the photo: Upright modes,
vertical and horizontal perspective, rotate, aspect, scale, and offset, with
the crop constrained to the image by default. Export reproduces both at full
resolution.

While a Transform is applied, the original view and the split are not
available, because the preview shows only the transformed photo. Reset
Transform to compare again.

These controls are there to help you land the JPEG. They are not meant to turn
the app into a full desktop RAW editor.

## 9. Export The JPEG

Export becomes available only when LumaForge can rebuild the selected source and
color graph through the full-resolution export path. If export is disabled, read
the status message instead of assuming the preview image can be saved as the
final result.

This is intentional. LumaForge should fail closed rather than silently export a
lower-resolution preview or a JPEG with a different color path than the one you
approved.

On a phone, Export is the button at the top right. It opens the export panel
with the photo still in view and explains what is missing when export is not
ready.

After a Transform change, export waits until the preview shows the new
framing. A Transform that leaves too little usable image, or that cannot be
reproduced at full resolution, keeps export disabled until you reduce or reset
it.

The JPEG is written at a fixed quality of 0.92. When it is ready you can
download it, copy or share it where the browser supports that, and download its
render manifest once the manifest is sealed. A browser that cannot copy a JPEG
gets a labeled preview-size copy instead. If you change the photo afterwards,
that JPEG no longer matches it: export again before delivering it.

To free memory for the export, LumaForge releases the preview while it runs.
Afterwards the JPEG stays available, and Restore preview brings the photo back
so you can keep editing.

An HQ preview JPEG, where the export panel offers one, is a smaller file made
from the preview (at most 12 megapixels). It is labeled as an HQ preview, it
never includes a Transform, and it is not the full-resolution export.

Turn on HDR gain map, above the export buttons, to add a gain map to the
full-resolution JPEG. Every viewer still opens the same SDR JPEG: its image
data is byte for byte what a plain export writes, and LumaForge adds only the
gain map and the metadata that points to it. A viewer that reads ISO 21496-1
gain maps on an HDR screen can show highlights brighter than SDR white.
The HDR rendition has a nominal peak of 1000 nits. The HQ preview JPEG
never carries a gain map. The option needs a look without a LUT, a creative LUT
whose output is camera log, or a LUT whose output is HLG or PQ. A creative
LUT with a camera log output keeps the scene, so its highlights above SDR
white become the HDR picture, mixed in at the look strength. An HLG or PQ
output is an HDR picture already, mixed in the same way; the SDR JPEG is that
picture with its highlights rolled off onto SDR white.
An SDR display output, which every Camera Raw profile and recipe has, has no
HDR rendition. A log output defines one only when the LUT role is
scene-creative. For either refusal, turn off HDR gain map to export the
full-resolution SDR JPEG. An otherwise-ready HQ preview JPEG remains
available.

While the option is on, the export panel lets you choose what the preview
shows:

- SDR: the picture every viewer sees.
- HDR, on an HDR screen in a browser with WebGPU: the HDR picture, as far as
  the screen reaches.
- Above SDR: what sits at or below SDR white in gray, and what rises above it
  in amber through magenta toward the 1000-nit peak.
- Stop down: the HDR picture 2.3 stops darker, so its peak sits at SDR white.

These views change only the preview, never the file. Turning the option off,
starting an export, or closing the export panel on a phone puts the preview
back on SDR, and it stays SDR while Transform covers the photo.

If an earlier export of the same file was interrupted, for example because the
tab closed or the device ran out of memory, the export panel can tell you when
you load that file again in the same browser, and the next export you start
uses a safer setting. That export starts from the beginning: LumaForge does
not resume a partial file and never exports on its own.

## 10. Compile A Look

Compile makes a file a camera or Camera Raw applies, from a kept look. On a
computer it sits on the Look card under the Strength row; on a phone, on the
look's page. A look that is not kept asks you to keep it first, and compiling
needs this browser's look library. You do not need a RAW open to compile.

Choose the target: LUMIX (.CUBE) for a Panasonic LUMIX camera, or Camera Raw
(.xmp) with a Table grid of 32³ or 64³. The file carries the look at the
strength on the Strength row (on a phone, the one set in the Look deck);
Adjust edits are not in the file. Choose Compile. While LumaForge measures the
file against the look's reference render, Cancel stops it.

Before any download, the result shows:

- the verdict: Exact, Close, Approximate or Refused;
- ΔE00 p50 and p95: how far the file's colors land from the look's own over
  LumaForge's fixed test set of colors (lower is closer; the
  [FAQ](./LUT_AND_EXPORT_FAQ.md) lists the limits for each verdict);
- how the target's model is known: specified, measured or unverified;
- notes about the file: that it keeps the look's own table at another grid
  than the one you chose, that a table over 32³ needs Camera Raw 18.7 or
  later, or that Camera Raw's Amount slider blends differently from this
  page's strength;
- for an approximate or refused file, each limit that kept it from the next
  verdict, with its value: the overall p50 or p95, neutral grays or skin
  tones. A refusal whose overall p95 looks fine names the colors
  that missed.

For an exact or close file, the Download button, which names the file, takes
it. An
approximate file asks first and names its p95; Download anyway takes it. A
refused compile says why and gives no file. Changing the look, the strength,
the target or the grid drops the result.

A file you download or write to a card is recorded in this browser's library
with the report it was compiled under, so Verify can check it later.

### Take A LUMIX File To The Camera

A LUMIX file downloads under its card name: up to eight letters and digits of
the look's title, in capitals, then `.CUBE` (a look titled Warm skin becomes
`WARMSKIN.CUBE`). When another file already holds that name, for example a
file compiled from another look with the same title, the end of the name
gives way to the start of the file's digest. The camera reads the file from
the card's root.

Where the browser can write to a folder you pick (desktop Chromium-family
browsers, such as Chrome and Edge), Write to card… sits beside the download,
behind the same confirmation for an approximate file. Pick the card's root
folder:

- LumaForge never replaces a file it finds there. When the card already holds
  this file, it says so; when another file has the name, it writes under the
  next name.
- After writing, it reads the file back and tells you if the card did not keep
  the bytes.
- If the folder has no DCIM folder, the file is still written, and LumaForge
  warns that the camera reads looks from the card's root.

### Use A Camera Raw Profile

For a Camera Raw profile, the result names the folder Camera Raw loads
profiles from: `/Library/Application Support/Adobe/CameraRaw/Settings` on
macOS, `C:\ProgramData\Adobe\CameraRaw\Settings` on Windows. Camera Raw's
Profile Browser can also import the file with Import Profiles and Presets.

## 11. Verify A File

Verify checks a LUMIX `.cube` or Camera Raw `.xmp` file against a kept look. It
sits under Compile. Choose Verify a file… and pick the file; while LumaForge
measures it, Cancel stops it.

- A file this browser took from this look is compared with each report it was
  taken with: Match, Borderline (within the tolerance, but at the edge
  of a verdict) or Mismatch, with the recorded and measured verdicts, the
  measured ΔE00 p50 and p95, and, for a mismatch, what differs.
- Any other file is measured afresh at 100% strength and shows its verdict.
- A file that is neither a LUMIX card file nor a Camera Raw profile, a damaged
  file, and a look the file's target cannot take are refused, with the reason.

Nothing is stored, and showing another look drops the result.

## Quick Troubleshooting

If the preview does not appear:

- Try a modern desktop browser with WebGPU.
- Try a smaller RAW file or a different file from the same camera.
- Refresh the page and load the file again.

If the LUT result looks wrong:

- Check whether the LUT was made for display Rec.709/sRGB or a camera log
  profile.
- Try the matching camera log family if the LUT name mentions one.
- Reduce look strength before changing multiple settings.

If export is unavailable:

- Check the export status in the lab.
- Confirm the source file and LUT contract are supported.
- Treat the preview as a preview, not the final export path.

If a compile is approximate or refused:

- Read the reason the result gives.
- For Camera Raw 18.7 or later, try the 64³ table grid.
- See [LUT and Export FAQ](./LUT_AND_EXPORT_FAQ.md) for what each verdict
  means and why some looks measure worse in Camera Raw.

If Write to card… is missing for a LUMIX file:

- Your browser cannot write to a folder you pick. Download the file and copy
  it to the card's root.
