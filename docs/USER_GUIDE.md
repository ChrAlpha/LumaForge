<div align="right"><strong>🇬🇧English</strong> | <strong><a href="./USER_GUIDE_zh.md">🇨🇳中文</a></strong></div>

# RAW Lab Guide

This guide covers the normal LumaForge flow:

```text
single RAW file -> preview -> look or LUT -> compare -> JPEG export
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
ships with it, with the look you chose on it, on a computer and a phone alike.
You can try, keep and compare looks there before you pick a photo.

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
You can also keep no look and finish the photo with tone and color alone.

LUTs from an online catalog, such as the default LumaForge Profiles catalog,
arrive with the contract their catalog entry declares, so you do not have to
choose one. If an entry's contract cannot be read, LumaForge reports an issue
for it when you pick it, and you choose that LUT's contract as for your own
file.

For your own `.cube` LUT, add the file and choose the input and output contract
if LumaForge asks for it. The contract tells the app what kind of image the LUT
expects and what kind of image it produces. A look you keep, with its contract,
stays in this browser's look library, so the same file opens with it the next
time you add it. A Camera Raw profile and a recipe declare their own contract.

On a computer, the looks you keep are listed under Looks, beside the photo on a
wide window or as the first card of the tool rail on a narrower one. A file
whose contract is known is kept as you add it. A file that waits for a
contract, a catalog entry, and any contract you try on a look are only tried:
they draw on the photo, or on the reference scene before you open one, and
nothing is stored until you choose Keep. Keeping a changed contract replaces
the look you opened. The Look card shows where the active look stands (Kept,
Not kept, Contract changed), its source and identity, and exports a kept look
as its untouched source plus a contract file, which `lmfg look ingest <source>
--contract <file>` reads back to the same look. Choose a look under Looks to
apply it again later.

On a phone the same rules hold, before a photo too. The Look strip lists the looks you keep
beside the catalogs, and the line under it offers Keep once the look on the
photo has its contract and is not kept yet, while this browser can keep
looks. Looks, at the end of that line, lists the looks you keep
and the catalogs. Tap the look on the photo in the strip for its page: where
it stands, its source and identity, Change contract, and Keep, Export, Remove
and Clear.

Online LUT catalogs are requested only when a view that lists them opens, such
as a catalog source under Looks on a computer, or the Look strip or Looks
sheet on a phone. The Look strip is on a phone's first screen, so there its
catalogs load as the lab opens. A shared `?luts=` link loads the catalog it
names right away. A catalog that fails to load waits until you choose Retry or
Refresh.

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

## 5. Compare Before Export

Use compare mode to check the original and processed result. This is especially
useful for strong LUTs, because a look that feels good at first can push skin
tones, skies, or shadow detail too far.

On a phone, tap the round compare lens on the photo to turn the split on or
off, and hold it to see the original until you let go.

Without WebGPU, the slower CPU preview has no split. Switch between the
original and the processed photo instead: with the Processed and Original
buttons under the photo on desktop, or by tapping the compare lens on a phone.

## 6. Adjust And Transform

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

## 7. Export The JPEG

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
An SDR display output has no HDR rendition. A log output defines one only
when the LUT role is scene-creative. For either refusal, turn off HDR gain
map to export the full-resolution SDR JPEG. An otherwise-ready HQ preview
JPEG remains available.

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
