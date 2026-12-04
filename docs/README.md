<div align="right"><strong>🇬🇧English</strong> | <strong><a href="./README_zh.md">🇨🇳中文</a></strong></div>

# LumaForge Help

LumaForge keeps photographic looks and uses each one the same way everywhere:
on a RAW photo in the browser, and in a file for a LUMIX camera or Camera Raw.
It keeps the photo on your device, asks only for the color details a look
needs, exports a JPEG only when the full-resolution path can reproduce the
result safely, and tells you how closely a compiled file reproduces the look
before you take it.

Start here if you want to use the RAW lab, not build or extend it.

## Guides

- [RAW Lab Guide](./USER_GUIDE.md): load a RAW file, choose and keep looks,
  author a recipe, compare, export, and compile or verify a look.
- [LUT and Export FAQ](./LUT_AND_EXPORT_FAQ.md): choose a LUT contract, understand
  disabled export states, read compile verdicts, and check browser
  compatibility.

## The Short Version

To finish a photo:

1. Open the RAW lab at `/raw`.
2. Choose a look: add a `.cube` LUT, a Camera Raw `.xmp` profile or a `.json`
   recipe, or pick one from an online catalog. Until a RAW is open, the look
   shows on a reference scene.
3. Drop or pick one RAW file.
4. Wait for the preview to become useful.
5. Compare the original and processed result.
6. Export a JPEG when LumaForge says the full-resolution path is ready.

To take a look to a camera or Camera Raw:

1. Choose Keep, so the look is listed under Looks.
2. Under Compile, on the look's card (on a phone, the look's page), choose
   LUMIX (.CUBE) or Camera Raw (.xmp), then Compile.
3. Read the verdict and its ΔE00 before you download the file or write it to
   a card.

## What LumaForge Is Good At

- Trying familiar looks on RAW photos without installing a desktop editor.
- Keeping the selected photo local in the browser.
- Making LUT input and output choices explicit enough to avoid common color
  mistakes.
- Keeping the looks you trust in the browser, each with its contract and
  original file.
- Exporting a full-resolution JPEG when the source file and color graph are
  supported.
- Compiling a look for a LUMIX camera or Camera Raw, with its difference from
  the look measured before you take the file.

## What It Is Not

LumaForge is not a photo catalog, batch processor, cloud editor, or full
professional grading suite. It deliberately avoids account systems, native
helpers, node graphs, masking, denoise workflows, and unlimited adjustment
stacks.

If you need those tools, Lightroom, Capture One, DaVinci Resolve, or another
full editor is the better fit. LumaForge is narrower on purpose: one RAW file,
one controlled look, one trustworthy JPEG, and camera files whose fidelity to
that look is measured.
