---
name: LumaForge
description: Browser-local RAW finishing lab with color-safe guardrails.
---

# Design System: LumaForge

## Theme contract (read first)

`/raw` and the landing are both fixed cool-slate surfaces (hue ~255). They
ignore `data-theme` and stay dark in every system theme. Pastel `data-theme`
remains available to shared surfaces outside those scoped roots; do not infer
that it controls either the landing or `/raw`.

The `--color-lf-*` tokens are the darkroom design system, defined once in
`src/styles/tailwind.css` `@theme` with their true dark values (consumed by the
`ui` Button/Slider/Chip primitives and `/raw`, as CSS vars and Tailwind
utilities). Token roles: `surface` / `surface-raised` / `surface-sunk` /
`surface-muted` (chrome surfaces), `on-surface` / `on-surface-soft` (text),
`on-photo-ink` and `on-photo-*` (over the photograph), `darkroom-stage*` (the
warm export moment), and the hue roles `green` / `amber` / `rose` / `sky` /
`hist-*`. The landing has a separate, fixed cool-slate palette under
`.lf-landing` in `src/modules/landing/landing.css` (its own `--lf-*` names, no
`color-` prefix). Its neutral hue is deliberately aligned with the darkroom,
but the two token scopes are not interchangeable.

## 1. Overview

**Creative North Star: "The Calibrated Photo Lab"**

LumaForge should feel like a precise photo lab that has already removed the unsafe switches before the user arrives.
The visual system combines photographic drama with product restraint: large confident type, opaque cool-slate surfaces, dark image overlays, and explicit color-contract rails.

The system rejects generic SaaS polish.
Avoid purple gradients, hero metrics, repeated icon-card grids, glassy panels, and vague technical decoration.
The landing is not a generic dark SaaS shell or a dense grading suite.
It should feel approachable for a casual RAW shooter while still signaling that careful color work is happening underneath.

Product surfaces inherit the same brand atoms — green action affordances, amber contract labels, strict hairlines, and plain-language guardrails — but the substrate splits into two registers:

- **Brand / Landing.** Opaque cool-slate canvas with editorial spacing, real photography, and sparse calibrated accents.
- **Workspace Chrome (`/raw`).** Photo-first dark on-photo chrome described in §6. Photographic-judgement environment, slate-and-glass, the photo owns the surface.

Both registers share the hue-255 neutral family, `lf-green`, `lf-amber`, `lf-rose`, Geist Sans, the same rounded scale, and the same component grammar (Compare Panel, Contract Rail). They diverge in material and density: the landing is opaque and spacious; `/raw` frames the photo with solid slate plates, keeps glass for the controls on the photo, and uses tighter task surfaces.

**Key Characteristics:**

- Photographic first: use real image surfaces when explaining RAW, LUTs, comparison, or export.
- Color-safe: controls expose compatible contracts, not free-form mystery knobs.
- Scene-referred by default: camera-log LUT work starts from RAW scene-linear data, not from display sRGB.
- Calibrated tint: neutral surfaces carry a faint cool-slate hue rather than pure black or white.
- Visible boundaries: use hairlines, rails, numbered steps, and contract chips instead of decorative cards.
- Browser-local confidence: repeat no upload, no native helper, no account, and no license friction where relevant.

## 2. Color roles

The current landing and `/raw` palettes are separate fixed-dark scopes aligned
to a low-chroma hue-255 neutral family. OKLCH is the canonical color notation.

### Primary

- **Lab Green** (`oklch(0.59 0.15 153)`): Primary action color for starting, exporting, confirming safe contract choices, and active product states.
  Use sparingly so it remains a clear call to action.
- **Deep Lab Green** (`oklch(0.37 0.105 155)`): Secondary success markers and textual emphasis where primary green would be too loud.

### Secondary

- **Calibration Amber** (`oklch(0.78 0.16 63)`): Kicker labels, contract-rail numbers, and explanatory highlights.
  Use it to introduce color-science concepts, not for generic warnings.
- **Sensor Rose** (`oklch(0.62 0.17 346)`): Occasional secondary proof icon or profile-family accent.
  Keep it rare.
- **Preview Sky** (`oklch(0.65 0.1 214)`): Occasional technical proof accent, especially for preview, browser, or runtime capability references.

### Neutral

- **Landing Base** (`oklch(0.075 0.006 255)`): Fixed landing substrate.
- **Landing Raised / High / Sunk** (`oklch(0.105 0.007 255)`, `oklch(0.135 0.008 255)`, `oklch(0.055 0.006 255)`): Opaque depth steps for navigation, trust bands, and inset surfaces.
- **Landing Text** (`oklch(0.94 0.012 255)`): Primary text. Secondary and muted roles lower lightness while retaining the same hue family.
- **Tinted Hairlines** (`oklch(0.9 0.01 255 / α)`): Borders, rails, and structural separators.
- **Workspace Neutrals:** Use the `--color-lf-*` roles documented in §6; do not copy landing-local values into `/raw`.

### Named Rules

**The No Pure Neutral Rule.** Do not use pure black or pure white.
Every neutral should carry a small cool-slate tint.

**The Green Means Go Rule.** Primary green is reserved for the main action or an export-safe state.
Do not use it as casual decoration.

**The Amber Explains Color Rule.** Amber belongs to labels, rails, and color-contract explanation.
It should not become a generic warning color.

## 3. Typography

**Display Font:** Geist Sans with system sans fallback\
**Body Font:** Geist Sans with system sans fallback\
**Label/Mono Font:** Geist Sans for labels; mono is only for code, file facts, or actual technical values.

**Character:** The system uses one committed sans family with aggressive weight contrast.
It should feel engineered and photographic, not editorial, cute, or generic.

### Hierarchy

- **Display** (860, `clamp(3.05rem, 10vw, 6.8rem)`, `0.9`): Brand wordmarks and one-off hero statements only.
- **Headline** (830, `clamp(2.35rem, 5vw, 3.4rem)`, `1.04`): Section propositions and major product claims.
- **Title** (760, `1.46rem`, `1.15`): Proof points, panel titles, and compact component headings.
- **Body** (400, `1.03rem`, `1.65`): Explanatory copy.
  Keep body text near 65 to 75 characters per line.
- **Label** (780, `0.76rem`, uppercase, no letter-spacing): Kicker labels and short contract group labels.

### Named Rules

**The One Big Word Rule.** Use display scale for the page or view’s central idea, not for every section.

**The Contract Label Rule.** Labels may be uppercase, but body copy should stay sentence case and plain.

**The No Costume Mono Rule.** Do not use monospace as shorthand for “technical.”
Use it only when the text is truly code, metadata, or a numeric readout.

## 4. Elevation

The system is mostly structural, not shadow-heavy.
Depth comes from photographic layers, tonal bands, hairline rails, and image overlays.
Shadows are allowed on floating image comparison panels, but they should feel like a heavy print or light table surface, not glass.

### Shadow Vocabulary

- **Photo Panel Shadow** (`0 28px 72px oklch(0.025 0.008 255 / 0.58)`): Use for large preview or comparison panels that sit above photography.
- **No Shadow Rest State**: Product controls, lists, chips, and workflow rows should usually rely on borders, tonal surfaces, and spacing instead of drop shadows.

### Named Rules

**The Flat Controls Rule.** Controls are tactile through color, border, and motion, not through heavy shadow.

**The Image Gets Depth Rule.** Reserve dramatic depth for photographs and comparison surfaces.

## 5. Components

### Buttons

- **Shape:** 8px radius, minimum height 46px, inline icon plus text when action meaning benefits from an icon.
- **Primary:** Lab Green background, dark green-tinted text, 18px inline padding, 1px green border.
  Use for start, export, confirm, and safe primary actions.
- **Hover / Active:** With motion enabled, lift hover by `translateY(-1px)` and press to `translateY(1px)`. Shift hover to Hover Green over 180ms ease-out.
- **Focus:** Keep geometry stable and use the visible Lab Green focus ring.
- **Reduced motion:** Remove spatial hover and press movement.
- **Secondary:** Dark translucent ink surface on photographic or dark backgrounds.
  Use a tinted 1px border.
  Never compete with the primary action.

### Chips

- **Style:** Pills with 999px radius, 1px tinted translucent border, compact padding, bold text, and optional check icon.
- **Role:** Contract chips show resolved safety facts such as RAW technical development, target gamut, target log curve, LUT output, and Rec.709 JPEG.
- **State:** Selected or verified chips should use an icon plus text, not color alone.

### Cards / Containers

- **Corner Style:** 8px for image panels and framed previews.
  Avoid large rounded corners on serious product surfaces.
- **Background:** Use the scoped landing cool-slate roles or `/raw` darkroom overlays.
  Do not put cards inside cards.
- **Shadow Strategy:** Only large image panels get the Photo Panel Shadow.
- **Border:** Prefer 1px tinted hairlines.
  Do not use colored side stripes.
- **Internal Padding:** Marketing sections use generous responsive padding.
  Product panels should use tighter, task-oriented padding.

### Inputs / Fields

- **Style:** Use scoped cool-slate or darkroom surfaces with a 1px hairline.
  Radius should stay near 8px.
- **Focus:** Shift border or ring toward Lab Green, paired with text feedback when the state affects export safety.
- **Error / Disabled:** Disabled export or unsupported source states must explain the blocker in plain language.

### Navigation

- **Style:** Minimal sticky brand nav over the landing, then compact product navigation inside tools.
- **Typography:** 0.82rem to 0.95rem, strong weight, no all-caps body navigation.
- **Mobile:** Hide secondary text links if necessary, but keep one route to source or support and one route to the RAW lab.

### Signature Component: Compare Panel

The compare panel is the system’s signature motif.
It uses a real photograph, a vertical split, a circular handle, and paired labels.
It should communicate “before and after” instantly without needing explanatory copy.
When reused in product surfaces, keep the split line crisp and avoid making it decorative if there is no real comparison state.

### Signature Component: Contract Rail

The contract rail explains why LumaForge is safe.
Use numbered steps or verified chips to show ordered color math.
It should never become a generic timeline.
Every rail item must correspond to a real transform or safety gate.

For camera-log LUTs, the contract rail should make the scene-referred path visible: RAW technical development, scene-linear handoff, LUT input gamut, LUT input transfer, declared LUT output, and final photo output.
Do not describe the default path as display sRGB followed by a LUT.

## 6. Workspace Chrome (RAW)

The `/raw` workspace runs in a **photo-first dark on-photo chrome**.
The photograph is the substrate; the topbar, tool rail, and export footer frame it as solid slate plates, and only the controls that sit on the photo are glass.
This is the canonical environment for evaluating RAW color, on desktop and mobile alike.

This register applies **only inside `/raw`**.
The landing uses its own opaque cool-slate register; shared non-workspace
surfaces may still follow Pastel `data-theme`.

### Why the split

The landing and `/raw` share neutral hue and accent intent, but `/raw` is the
photographic evaluation environment. Its photo-first chrome lets the photograph
own the stage without turning the landing into a grading cockpit. The workspace
keeps the brand accents while using denser, photo-aware material.

### Palette

The chrome retokenizes the substrate, not the accents:

- **On-Photo Paper** (`oklch(0.118 0.006 255)`): Substrate of topbar, tool rail, and panels. Slate with imperceptible cool tint.
- **On-Photo Paper High / Low / Warm**: `oklch(0.16 0.007 255 / 0.9)`, `oklch(0.085 0.006 255 / 0.74)`, `oklch(0.18 0.008 255 / 0.78)`. Tonal bands inside the chrome.
- **On-Photo BG / BG Strong**: `oklch(0.125 0.006 255 / 0.56)`, `oklch(0.105 0.006 255 / 0.84)`. Hover / pressed / open washes.
- **On-Photo Bord / Bord Soft**: `oklch(0.9 0.006 255 / 0.34)`, `oklch(0.9 0.006 255 / 0.18)`. Hairlines and structural seams; prefer the soft variant.
- **Hero Ink** (`lf-on-photo-ink`): Primary text on all chrome surfaces.
- **Stage Base** (`oklch(0.064 0.006 255)`): Behind the preview frame; deepest slate.
- **Stage Panel / Hairline**: `oklch(0.13 0.006 255 / 0.78)`, `oklch(0.96 0.006 255 / 0.2)`. Compare handle and stage overlays.
- **Lab Green / Sensor Rose**: Unchanged. Used for ready state, focus rings, and destructive hover.

### Lift Wash Ladder

Every structural lift in the chrome — hover wash, track fill, active thumb, top highlight, seam — is the same cool-white hue at different opacities.
The hue is `oklch(0.96 0.006 255 / *)`, which matches the stage hairline.
Warmth is reserved for accent (`lf-green` for ready / focus / committed) and destructive (`lf-rose`); structural lifts stay cool so the chrome reads as one continuous material instead of switching tints between surfaces.

The ladder, lowest to brightest:

- **5% (lift-soft)** — tool card hover, segmented track fill, tool rail seam, `.raw-lab-shell` atmospheric wash.
- **6% (lift-medium)** — topbar button hover, tool rail inner highlight.
- **8% (lift-card)** — tool card open top highlight, stage frame top highlight, export footer top inset.
- **10% (lift-strong)** — segmented thumb active fill.
- **14% (lift-highlight)** — segmented thumb top highlight, compare handle inset highlight.

Do not pull structural lifts from `--color-lf-on-photo-ink` (warm).
A warm wash inside the cool-keyed chrome breaks its material continuity.

### Topbar

- 52px min-height, a solid slate plate with no `backdrop-filter` (see "Topbar and Tool Rail Are Plates").
- Brand block on the left (24px icon with 1px inset ring, title at 0.875rem semibold tracking-tight, subtitle at 0.685rem at 52% opacity).
- Action cluster on the right is **ghost-style**: rest is `bg-transparent`, hover is the **lift-medium wash** (`oklch(0.96 0.006 255 / 0.06)`), focus is 2px `lf-green/80` outline with -1px offset.
  Hover wash must come from the ladder above, not from `bg-on-photo-bg` — on the topbar's near-floor substrate that token resolves to ~L=0.11 over L=0.09 and the hover becomes invisible.
- On desktop a 1px hairline divides the locale toggle from the file actions. The mobile topbar has no locale toggle: Language lives in its More menu so the meta line keeps room for the camera name.
- Destructive action (reset) gains a `lf-rose/14` hover and `lf-rose/70` focus ring; it never asserts itself at rest.
- Press feedback is a `translateY(0.5px)` micro-shift, not a scale.

### Tool Rail

- Right column, a solid dark on-photo plate with no `backdrop-filter`: the rail sits beside the stage, so there is no photo behind it to tint it.
- No drawn border; the seam to the stage is an inset hairline `inset 1px 0 0 oklch(0.96 0.006 255 / 0.06)`.
- Scrollbar uses the dark thumb token, scrollbar-gutter: stable to prevent jitter on first scroll.
- Tool cards are Radix Accordion items:
  - Rest: transparent border, no fill.
  - Hover: **lift-soft wash** (`5% cool white`) — a lift, not a recolor.
  - Open: gradient fill, top highlight at **lift-card** (`inset 0 1px 0 oklch(0.96 0.006 255 / 0.08)`) + lower inset shadow for depth.
  - Trigger: 32px min-height, label color ladder `66 → 88 → 100%`, chevron `40 → 64 → 72%`.
  - Focus-visible: inset 2px `lf-green/80` outline (does not collide with the open hairline).
  - Fold: the body's row runs `grid-template-rows` 0fr ↔ 1fr over 220ms on `ease-lf-standard` while the body fades and rises 4px; the chevron rotates in CSS. Nothing animates a property the body's subtree inherits, so a fold restyles only the card it moves.
  - A folded body stays mounted but hidden and inert under React `<Activity>`: its state (the HSL axis in view, which catalog is open) survives a fold, while its effects stop until it opens again.
- Meta strings on triggers use `tabular-nums` so counts (e.g. histogram clipping) do not reflow as values cross thresholds.

### Look Library and Look Page (desktop)

- The desktop surface is look-centric: the looks the user keeps, the stage, and the rail. At 1200 CSS px and wider the look library is a column of its own left of the stage, on the same on-photo plate as the rail; narrower, it is the rail's first card. There is no route or view switch on desktop.
- One selection: choosing a look in the library makes it the active look and draws it on the photo, or on the reference scene before one opens.
- Trial, then Keep. A file whose contract is known is kept as it is added. A file waiting for a contract, a catalog entry, and any contract tried on a look are trials: they draw and export as a candidate and write nothing until Keep. Keeping a changed contract replaces the look it was opened as. Keep never writes over or merges into another look the library keeps: when the library already holds the same look under another record, nothing changes and the toast names the look it is kept as. A file that brings such a look stays Not kept.
- The library lists kept looks newest first (two looks under one title each show the first twelve characters of their look SHA-256, as their pages do), the candidate on top marked Not kept, and entries this build cannot open named for what they are (an unreadable look offers Remove; a newer build's look is left alone). The catalogs sit under the list. Under the file drop zone, "New recipe" starts an empty recipe as the candidate, at full strength so its targets read as set.
- A recipe look's card shows a Recipe section under the look page: its name (renamed as it is typed), its points as the picked color beside what it becomes, and the selected point's target as Lightness, Chroma and Hue rows (OKLCH) that rest at the picked color; a target outside sRGB keeps its lightness and hue at the largest chroma sRGB holds. "Pick from photo" puts a crosshair over the stage with a line saying to click the photo (Escape cancels); the stage also takes focus as a point on the photo that the arrow keys move (Shift further) and Enter picks, and focus comes back to Pick. The click adds a point whose target starts at the color the look receives there (the 5x5 patch under the cursor, at any zoom, pan or split) and selects it. Pick says why it is off while looks cannot change, without a RAW, under a Transform, or at 256 points, and a pick waiting ends when any of these comes or another look takes the page. Every edit shows at once and lands as a trial that writes nothing; Keep waits while an edit resolves, so it stores what the page shows, and an edited or renamed kept recipe stands changed until Keep replaces it. A recipe keeps its grid; a new one is 33³. Leaving the name blank puts the name back.
- The look page (the rail's Look card) names the active look and where it stands (a green Kept chip, or a neutral Not kept / Changed chip), its source, one fact per row so none is cut off (file, format and the first twelve characters of the file's SHA-256, or catalog entry and version, license, and the catalog's host or that the entry was opened directly), its look SHA-256 (twelve characters, copyable), its renditions (SDR, or SDR and HDR), the contract rail with Change contract, and the strength row. Its actions are Keep (or Keep changes), Export source and contract (a kept look only), Remove from your looks, and Clear. Keeping a new contract over a look that files were compiled from leaves that look in the library beside the new one, and the toast says so. While an export runs or holds the preview, every look control (the library, the catalogs, the contract rail, these actions, Compile and Verify) is disabled and the look card says why.
- Under the strength row, the look card's Compile section makes a file a camera or Camera Raw applies, from a kept look only (a candidate is asked to Keep first; while the library cannot open the section says compiling needs it). It names the strength it bakes (the strength row's) and says Adjust edits are not in the file. A segmented control chooses LUMIX (.CUBE) or Camera Raw (.xmp), with the table grid (32³ or 64³) for Camera Raw. While it measures, the section says so with a Cancel. The result shows the verdict (Exact, Close, Approximate, Refused) with a Lab Green check for exact and close, the pipeline's ΔE00 p50 and p95, and how the target's model is known, before any download, with what to know about the file: the look's own table grid when it keeps one other than the grid chosen, that a table over 32³ needs Camera Raw 18.7 or later, and that Camera Raw's Amount slider blends differently from the page's strength. Exact and close download in Lab Green under the file's delivered name; an approximate file asks for a confirmation that names its p95; a refused compile says why and offers no file. An approximate or refused result also names each gate that kept it from the next verdict (the overall p50, p95 or farthest sample, neutral grays or skin tones), so a refusal whose overall figures look fine says which class missed. A LUMIX file is offered under the card name the library claims for it: the title's eight-character stem, or the stem with a digest suffix when another file of the same title holds it. Where the browser can write to a folder it picks (desktop Chromium-family browsers), "Write to card…" sits beside the download, quiet, behind the same confirmation for an approximate file; it asks for the card's root and says under the actions what came of it: the file written, the file already there, that the folder has no DCIM folder, that the browser refused the folder, or that the card did not keep the bytes. A file already on the card under the name is never replaced: the write takes the next name. A Camera Raw profile says where Camera Raw loads profiles and that its Profile Browser imports them. Changing the look, the strength, the target or the grid drops the result.
- Under Compile, the Verify section checks a LUMIX or Camera Raw file against the kept look (a candidate shows no Verify; Compile asks for Keep). "Verify a file…" opens the file picker; the desktop library column's drop zone stays the one place a dropped file is added as a look. While it measures, the section names the file with a Cancel. A file taken from this look is compared with each report it was taken under: Match (a Lab Green check), Borderline or Mismatch, the recorded and measured verdicts, the measured ΔE00 p50 and p95 and the model, and for a mismatch the fields that differ. Any other file is measured afresh at 100% and shows its verdict. A file no target recognizes, one its target cannot read, and a look its target cannot take are refused with why. Nothing is stored, and showing another look drops the result.

### Segmented Controls

The desktop LUT contract tabs (input / output) and the Adjust / Transform tab groups render segmented controls; mobile chooses the contract in the Look deck as two steps under a back-and-step header instead of tabs.
Strength is not a segmented control: it is a continuous slider row (see The Adjust Scrub Contract).
Their paint is centralized in `src/modules/raw-processor/components/shared/segmented-chrome.ts` — a single source so a future polish loop changes the look in one file and every consumer follows.

Paint contract (cross-platform):

- **Track**: borderless **lift-soft wash** (`bg-[oklch(0.96_0.006_255/0.05)]`). No drawn hairline. The fill itself lifts the track above the chrome surface; a drawn hairline would dominate the control on the flat mobile LUT sheet and compete with the existing seams on the structured desktop tool card.
- **Inactive item**: `text-lf-on-photo-ink/72` at rest, `text-lf-on-photo-ink/92` on pointer hover — the segment under the pointer previews a lift before commit.
- **Active item**: `text-lf-on-photo-ink` (full) + **`font-semibold`** weight contrast.
  Weight is the readability anchor when the bg delta is subtle.
- **Active thumb**: **lift-strong wash** (`oklch(0.96 0.006 255 / 0.10)`) + 1px **lift-highlight** top inset.
  No outline ring, no drop shadow, no glass border: stacked together they make the segment read as crystalline rather than as one of the chrome's surfaces.
- **Focus ring**: 2px `lf-green/80` outline with -1px offset, matching topbar and tool card focus.
- **Sizes diverge by interaction only**: 44px min-height for touch, 28px for desktop LUT contract tabs (tab density).
  Paint stays one across all sizes.

There is no shared segmented primitive in `src/components/ui`: each consumer renders its own control and applies this paint.
Consumers own all color (track, item text, active thumb), as the Primitive Color Agnosticism Rule below requires of any primitive.

### Text Opacity Ladder

Every body / numeric / label callsite on dark chrome maps to a fixed step of the ladder.
The ladder lands every role above the WCAG AA floor on the slate substrate and preserves the label → value hierarchy.

- **Headline** (full `lf-on-photo-ink`) — tool card titles, file name in topbar, modal titles.
- **Hover label** (full `lf-on-photo-ink`) — anything under the pointer that wants to commit to "selected".
- **Numeric value** (`/80`, also `tabular-nums`) — Tone slider readout, histogram numeric counts when ready, file size and dimensions in the export result.
- **Hover-state previews** (`/92`) — inactive segmented item hover, ghost button hover.
- **Body / hints / notes** (`/72`) — tool card body copy, Tone / Compare / Histogram notes, LUT contract empty hints, online LUT source hints.
- **DT label** (`/62`) — definition terms in dl rows (ExportTool dimensions / file size, FileFactsTool, LUTProfileStatus input/output terms).
- **Closed trigger / subtitle / topbar subtitle** (`/52` – `/56`) — accordion closed-state title, subtitle copy, eyebrow labels.
- **Meta / disclosure dim** (`/40` – `/44`) — tool card meta strings, accordion chevron at rest.

Hover and active states brighten one or two steps; do not invent intermediate values mid-component.

### Stage and Compare Handle

- Stage padding is `clamp(14px, 1.45vw, 20px)`. Frame border is `oklch(0.96 0.006 255 / 0.08)` at 10px radius with a soft `0 22px 64px` photo-panel shadow + 1px inset top highlight.
- Compare handle circle is a glass panel (`backdrop-filter: blur(8px) saturate(120%)`) with `0.72` on-photo ink border at rest.
- Hover and drag earn an `lf-green` accent ring (4px `lf-green/18` halo), matching the same accent system the topbar focus and export-ready stripe use.
  Hover is desktop-only; **the drag state is shared** and also scales the knob to `1.06`, because mobile has no hover and otherwise had no state at all under the thumb while desktop had two.
- The handle spans the full frame so its hit area stays a 44px column, but the drawn split line is clipped to the photograph through `--raw-compare-track-top` / `--raw-compare-track-height`, published by `CompareSplitHandle` while it measures.
  A line that runs on through the mat reads as chrome instead of as a cut through the image.
- Before a RAW opens, the stage on both surfaces is the active look's reference render: a real photograph (the bundled reference scene, its device and source named in a caption on the photo) with the look on it. Its split sets the scene without the look against the scene with it, labelled "Without the look" and the look's title, wherever the surface's action policy offers a split: on desktop from the Compare tool, on a phone from the lens. With no look that draws it shows the scene alone, with no handle or labels: a compare appears only where there is something to compare. A scene that cannot load says so on the stage, and looks still change and keep.
- The RAW / final labels hang off `--raw-compare-track-bottom` so they sit on the photograph, and they draw above the split line rather than under it.
  They persist at 72% whenever the split is on the image and brighten to full on hover or drag. Side identity matters most at rest: you drag to place the split, then release to judge.

### The Adjust Scrub Contract

Both viewports answer a press on an Adjust row the same way, through
`useSliderScrub` and the pure `slider-scrub-model`. The Radix `Slider` stays
the visual and keyboard layer; the row owns the gesture between pointerdown
and pointerup.

- **Grab anywhere on the row.** The value jumps to the pointer, then follows it. No thumb hunting on either surface.
- **Touch direction-locks at 6px.** Horizontal is a scrub; vertical is a list scroll, which the row forwards to the surrounding scroller by hand (with momentum) because Chromium steals a `pan-y` gesture the moment the finger drifts vertically, and that drift is exactly the precision gesture below.
- **Precision comes from vertical distance** on touch: full speed within 28px of the track, half to 84px, quarter to 150px, then a twentieth. Deltas integrate, so crossing a band never jumps the value. The mobile HUD names the band; desktop uses **Shift** for one tenth and shows a `Fine` hint.
- **Detents are sticky.** Crossing one parks there until 10px of further travel, and a tap within 4px of its tick lands on it, so returning a field to 0 is reliable on a 180px track. Neutral is the one detent unless a row names others.
- **The amber value is the reset** on both surfaces, double-click also resets on desktop, and a press that starts on a control inside the row never starts a scrub. The readout stays one element across states, disabled at neutral, so activating it never unmounts the focused control.
- **Scrub is a state, not a hover.** Rows expose `data-scrubbing`; the pointer routinely leaves the row mid-drag, and mobile has no hover to lean on. The active row is marked with the cool lift wash on both surfaces; amber stays reserved for "this HSL band is open", a state that can coexist with scrubbing on the same row.
- **Both surfaces share one row anatomy:** label and value on the first line, a full-width track on the second. On a 393px viewport that gives touch a ~341px track, so the coarse pointer finally gets more resolution than the mouse rather than 58% of it.
- **Neighbours dim, they do not disappear.** A scrub fades sibling rows and the section chrome to 45%: the tonal neighbourhood is what a photographer reads while a value moves.
- **Strength is an Adjust row.** How much of the LUT reaches the photo is continuous, 0-100% in steps of 1 ("62%", 0 reads Off), on the same row on both surfaces. Its rest value is Standard (70%), so the readout goes amber and becomes the reset anywhere else, and the fill grows from 70. Light (40%), Standard and Strong (100%) are detents with a tick on the track and a 0.6rem name under it at /52. Arrows step 1%, Shift+arrows 10%. Without a LUT the row is disabled and says why. On mobile it sits compact in the Look deck (about the 44px the segmented control took) and a scrub takes the Adjust focus: the HUD reads "Strength 62%", the strip and footer dim.

### Fixed Frames Never Scroll

`.raw-lab`, `.raw-lab-shell`, `.raw-lab-stage`, and the desktop tool rail use
`overflow: clip` (with `hidden` first as the fallback). `hidden` still creates
a scroll container: it only removes the scrollbar, so anything that scrolls an
ancestor programmatically — a browser bringing a focused control into view, an
automated click, a screen reader moving the caret — can displace the whole
workspace with no affordance to put it back. Only the rail's inner region
(`[data-raw-tool-scroll]`) and the mobile Adjust list actually scroll.

### Mobile Shell: Tools, Lens, Action

Mobile `/raw` is built for finishing one photo quickly: choose a look, fine-tune, compare, export. The shell separates three kinds of control instead of making them peers.

- **Tools live in the dock.** The tab bar holds only Look, Adjust and Transform (Transform only when the feature is available). Tapping the active tool collapses or reopens the deck; the shared-layout indicator under the active tab is the cool lift, and it only shows while that tool's panel is on screen. Before a RAW opens Look is the only tool, so its deck stands alone with no tab bar.
- **Compare is a lens on the stage.** A 32px glass button (44px hit area) at the top-right inside the photo. A tap turns the split on or off and the split survives tool switches, so a value can be adjusted while comparing. Holding the lens, or long-pressing anywhere on the photo, peeks the RAW until release. A double-click or double-tap on the split handle returns it to 50% and resets zoom. When Transform geometry is applied, or before a photo while no look draws on the reference scene, the lens is disabled and a tap says why for 2s. On the scene its hold shows the scene without the look. The first time the lens works on a device it shows a one-time hint beside it; on the reference scene the hint hangs below the lens, since the scene's caption holds the lens's row.
- **Export is an action, not a tab.** The topbar's far-right pill states the pipeline fact: neutral lift when not ready (still tappable, the panel explains why), Lab Green when a full-resolution export is possible, a spinner and `NN%` while exporting, deep green with a check once a full-resolution JPEG exists. An HQ preview result keeps the neutral lift with a check and says HQ preview, here and in the panel title: it is the bounded compromise, never the export. It opens the export panel in the deck, where the photo stays visible; the panel recaps what will be written (resolution, look and strength, adjustment count, Transform) from real state only, and a close button returns to the previous tool. The HDR gain map option sits in the actions above the primary button it shapes; once it is on, a segmented control under it chooses what the photo shows (SDR, HDR where the screen shows it, Above SDR, Stop down), one hint line says what that view shows, and closing the panel puts the photo back on SDR. Blocked reasons are neutral unless the cause is a color contract, which is amber and offers the route into the contract. As on the desktop footer, a busy stage keeps its own reason readable and only a running export changes a button: the one that started it shows a spinner and a 2px `lf-green` hairline filling along its foot, on a readable plate, while the panel title carries the percent.
- **Look is a strip on the photo.** The deck shows a horizontal strip of looks, the Strength row, and one footer line. The strip holds, in order: Original; the active look when no other tile stands for it, behind a slim label saying where it stands (Not kept); the looks the user keeps, newest first, behind Your looks; catalog entries grouped by family behind a slim vertical label; then Import look for a `.cube`, Camera Raw `.xmp` or `.json` recipe, and New recipe, which starts an empty recipe at full strength and opens it in the deck. The footer line holds the contract, quiet when confirmed and amber when it needs a choice. Then `· Keep` in Lab Green while the library is open and does not hold the look as it stands, and `Looks ›` at the end. A tap loads and applies a look while the photo keeps the current one until the new look is ready; tapping another look cancels the one still loading. Exactly one tile is applied (the library look the active look stands for, else the catalog entry it came from, else its own tile). It carries a cool-white inset ring and a check, and a tap on it opens the look's page. A loading tile carries a 2px progress bar, a failed tile a neutral `!` with Retry in the footer, a look still missing its contract a 7px amber dot. Trial, then Keep, as on desktop: a contract chosen here is a trial until Keep. A recipe look's footer offers Edit recipe where a table look shows its contract: the deck becomes the recipe, a list under the photo (back to the strip, the name renamed as typed, Pick from photo, the points as picked color beside what it becomes, and the selected point's Lightness, Chroma and Hue rows resting at the picked color). Pick from photo waits for a tap on the photo, with a line on the photo saying so; while it waits the photo takes no peek, pan or zoom, and Cancel pick ends it. Pick says why it is off before a photo, under a Transform, at 256 points or while looks cannot change. Keep waits while a recipe edit resolves. Choosing a contract happens inside the deck (input, then output) with the photo in view; a user `.cube` without a confirmed contract opens it on import, and a format that fixes its contract (a Camera Raw profile, a recipe) shows its contract without offering another.
- **Looks is a sheet over the photo.** `Looks ›` opens it on the user's looks, and the applied tile opens it on the look's page; a back arrow moves between them. The overview lists the active look first when the listing does not hold it, then the kept looks, newest first, the applied one marked with where it stands; looks that share a title show the first twelve characters of their look SHA-256. Entries this build cannot open are named for what they are, with Remove for an unreadable one. The overview also says when the library is opening, unavailable or needs a newer build, and holds the catalogs (add a catalog URL, refresh, remove, share, and browse a big catalog in full). A look chosen there, or from a catalog, lands on the photo and the sheet gets out of its way. The sheet is a solid plate, as a surface that is more than an overlay on the photo is: neither the photo nor the deck under it shows through. The look's page states its facts one per row (as on desktop) and its contract, with Change contract, which closes the sheet and opens the contract in the deck; a recipe's page offers Edit recipe, which closes the sheet and opens the recipe in the deck. Its actions are Keep (or Keep changes), Export source and contract for a kept look, Remove from your looks, and Clear, and under them the same Compile and Verify sections as on desktop at touch size; Compile bakes the strength set in the deck. While an export runs or holds the preview, they are disabled and the page says why.
- **More holds real actions only.** Replace RAW, File & pipeline details, Histogram (a checkable item), Language, then Reset session last behind a separator with rose only on hover and focus. Before a RAW is open it offers Language alone.
- **The first screen is the reference scene.** Before a RAW opens, the stage shows the active look on the reference scene, laid out as a photo with the scene's aspect, and Look's deck sits under it, so a look can be tried, kept and managed before any photo. The topbar's meta line names the RAW engine readiness in a few words first, so a narrow line cuts the count rather than the state, then the real supported-format count, with a dot that turns Lab Green once the engine is ready, and `Open RAW` takes the far-right place Export holds once a photo is open, in Lab Green. It never waits on the engine; choosing a file retries a failed warm-up. Without a look that draws, the lens is disabled and the footer says what the stage shows.

### Mobile Stage Insets

The mobile stage is photo-first.
`computeMobileStageLayout` (`src/modules/raw-processor/components/mobile/mobile-stage-layout.ts`) turns the shell size, the measured topbar and tab bar, the displayed preview's aspect, and the tool / deck / export state into `--raw-stage-inset-top` / `--raw-stage-inset-bottom` and a `--raw-photo-*` rect on the shell.
`.raw-lab-stage` consumes the insets as padding over a 240ms `cubic-bezier(0.22, 1, 0.36, 1)` transition that matches `DOCK_SPRING`, and the deck height moves on the same curve.

The stage region is exactly the photo's displayed height, so the frame's own centring anchors the photo flush under the topbar.
A 3:2 landscape photo is 393x262 on a 393x660 viewport in every tool and never moves on a tool switch.
List tools (Adjust, Transform, and Look while its contract is open inline) take what the photo leaves, between 200px and `min(38% of the viewport, 264px)`, and scroll their rows inside; Look's strip is as tall as its content, under the same cap.
The export panel is as tall as its content too, but a blocked reason, the recap, both buttons and the HQ preview's reason can pass that cap, so it takes the height from the photo the way a list tool does, leaving the photo at least 40% of the region between the topbar and the tab bar. Its actions hold the deck's bottom edge, so the primary action is never below the fold.
A list deck has no top padding: its section chrome sits flush under the deck's one top hairline.
A portrait photo takes all the height the deck leaves.
A scrub never changes the layout's inputs, so it never resizes the photo.
Before a RAW opens the reference scene takes the photo's place, laid out from the frame's aspect; while the scene or a first RAW loads, no aspect is known.
Without a known aspect the stage falls back to the whole region above the deck.
The compare lens, its hints, the peek pill, the CPU preview notice, and the floating histogram read the `--raw-photo-*` rect, so they ride on the photo rather than on the stage around it.
The CPU preview notice sits 8px inside the photo's top edge, beside the lens or below it on a narrow photo, never over it. It speaks of the photo's preview, so it waits for a photo: the reference scene keeps its caption clear and compares on either executor.
In the CPU preview, which has no split surface, the lens is an original toggle (`aria-pressed`, a hold still peeks) and the CPU stage draws no toggle row under the photo. A pinned original would hide every edit made under it, so a scrub starting, a tool change, or a look applied or cleared drops the pin.
On a photo too narrow to hold them clear of the lens, a lens hint drops below the lens and the peek pill leaves the lens's row the same way; both stay on the photo.

Immersive resets both insets to `0`, so entering immersive grows the photo back to full bleed in the same motion as the chrome fade.

Because the photo sits below the mobile topbar and above the deck rather than under them, those two are solid plates, not glass.
The topbar is the stage base (`oklch(0.064 0.006 255)`), only the top safe area plus 12px plus one 44px row tall, and the scrub HUD takes that same band.
With the histogram turned on, an Adjust, HSL or Strength scrub (not Transform) draws the same histogram at 96x28 to the right of the HUD value, in the band rather than on the photo, while the floating card steps aside; it fades over the surface fade (none under reduced motion) and is absent when the histogram is unsupported (CPU preview, Transform applied).
The histogram stays live during a scrub: runs are throttled to one per 150ms, sample at most 40k pixels while values move, and refine at the full budget once input settles. Runs measure on a worker, so a scrub never waits on one; where a worker cannot run, a run on the main thread yields to input whenever a chunk has worked 6ms, even partway through a band.
It runs only while a surface draws it: always on the desktop rail (the card or its trigger's clipping counts), on a phone only while it is turned on, and never in the CPU preview or over an applied Transform.
The tab bar (48px tabs, 4px above and below, plus the safe area) and the deck are `oklch(0.085 0.006 255)`; the deck carries a lift-card top highlight and the tab bar a lift-soft seam.
Glass stays with the overlays that sit on the photo: the compare lens, its hints, the peek pill, the CPU preview notice, and the histogram card.

Both GPU preview layers defer their backing-store resize until the container size
settles (90ms trailing), so an animating inset costs CSS scaling rather than a
pipeline pass per frame.

### Press Feedback

A press answers with a **0.5px downward shift** over 120ms: the desktop
command cluster, the desktop empty stage's upload dock, the mobile topbar
actions (including Open RAW, the Export action and the compare lens), the
mobile Adjust
section chrome, the Look strip tiles, the Looks sheet rows and actions, and
the mobile Export panel actions.
The mobile dock tabs are the one documented exception and keep their
`scale(0.96)` tap spring, because they are a segmented selector rather than
a button.

Write the shift with the CSS **`translate` property**, or with motion's
`whileTap={{ y: 0.5 }}`, never with `transform: translateY(...)`. Several
chrome buttons are motion components that own `transform` inline every frame;
a stylesheet `transform` is both swallowed by them and layers an unwanted
transition on the animation they are running.

Nothing in the chrome should be inert under a finger or a cursor. The shared
`Button` primitive still carries its own `active:scale`, which surfaces
outside `/raw` rely on; the chrome's `translate` composes over it rather than
fighting it.

### Export Footer (persistent action zone)

- The bottom of the tool rail is reserved for the export action and its result block.
- The buttons hold the foot of the rail. Every note (why full resolution or the HQ preview is refused, a low-memory plan, an interrupted export) sits above them, so a reason that comes and goes during a load never moves the button under the cursor. A note that changes fades in where the last one was.
- A busy stage keeps its own reason readable ("Building the first preview..."); only an export that is actually running changes a button. The button that started it shows a spinner and `Exporting N%`, with a 2px `lf-green` hairline filling along its foot, and keeps a full-strength plate rather than the disabled fade.
- Share, Copy, and Manifest show a spinner in place of their icon while they work (after 150ms, so an instant action never flickers), and take one press at a time.
- A 1px **lf-green ready-stripe** sits on top of the footer, opacity 0 → 1 as `canExport` flips true. This is the chrome's commit cue — Linear / X use the same idiom for "this is the action that ships".
- Footer plate is the deepest tone in the rail; an inset baseline shadow stratifies it below the tool card stack.

### Progress Overlay

- The export progress overlay runs in the same cool slate palette as the rest of the chrome (the shared mobile darkroom is warm amber; the desktop variant overrides it).
- Flat-handoff variant — used for full-stage export — paints a radial slate gradient with a darkroom film-strip overlay at 4% opacity.

### Topbar and Tool Rail Are Plates

The topbar and the tool rail sit beside the photo, not over it, so they are solid slate plates under a top gradient, as the mobile topbar and deck are.
They carry no `backdrop-filter`. A blur there samples only the slate behind it, so it changes nothing on screen, yet it re-blurs the plate's whole area on every rail scroll and card fold.
Measured on the empty `/raw` at 1440x900 in Chromium with software GPU, over seven card folds and forty wheel steps on the rail: the compositor's viz thread was busy 439-481 ms with the blur and 279-305 ms without, and screenshots with and without are identical over the topbar and the rail.

### Named Rules

**The Photo Owns the Stage Rule.** The photograph is the substrate; chrome is the layer over it. Topbar and tool rail must not compete with the photo for visual hierarchy.

**The Glass Is On the Photo Rule.** A chrome surface that sits on the photo (the compare handle and lens, their hints, the peek pill, the CPU preview notice, the histogram card) uses `backdrop-filter`, so the photo tints it. A surface beside the photo is a solid plate: with nothing behind it to tint, glass is cost without effect.

**The Slate, Not Black Rule.** Substrate is `oklch(0.064–0.12, c≈0.006)`. Never pure black. The faint cool tint distinguishes it from a generic dark UI and keeps it photographic.

**The One Accent Rule.** Lab Green is the only accent for ready / focus / committed states. Sensor Rose is reserved for destructive intent. No other accent enters the chrome.

**The Inset Hairline Rule.** Seams between chrome surfaces are inset shadows (1px top highlight + 1px bottom shadow), not drawn borders. Borders are reserved for the stage frame and tool card open state.

**The Cool Lift Rule.** Every structural lift (hover, track, active fill, top highlight, seam) uses the cool-white Lift Wash Ladder. Warmth is reserved for `lf-green` (ready / focus / committed) and `lf-rose` (destructive). Never pull a structural lift from `--color-lf-on-photo-ink` (warm) — it leaves a foreign warm element in an otherwise cool-keyed chrome.

**The Borderless Track Rule.** Wells, tracks, and group containers inside the chrome (segmented controls, dropdown wells, inline button groups) define their edge by a Lift Wash fill, not by a drawn `border-*`. Drawn borders depend on substrate contrast and read heavier on flat sheets than on structured surfaces; a fill-based well behaves the same on both.

**The Tabular Number Rule.** Any numeric meta in chrome (clipping counts, render time, file size, dimensions) uses `tabular-nums` so values do not reflow as they cross 10 / 100 / 1000.

**The Primitive Color Agnosticism Rule.** UI primitives in `src/components/ui/*` must NOT hardcode `@theme`-derived color tokens (`text-text`, `text-text-secondary`, `bg-fill-*`, `bg-background`, etc.) as defaults. `tailwind-merge`'s default classifier does not dedupe custom `@theme` tokens against arbitrary `bg-[oklch(...)]` / `text-[...]` overrides, so primitive defaults silently win CSS source order on any chrome variant whose `@media`-scoped overrides do not touch that specific token. Primitives stay structural (layout, size if necessary, shape); consumers — module / chrome — own all color decisions.

### Cross-platform parity

Desktop and mobile `/raw` share one set of tokens (`lf-on-photo-*`, `lf-on-photo-ink`, the stage palette), one set of idioms (solid plates around the photo and glass on it, photo-owned stage, ghost actions, lf-green accent), and one mental model.
Do not let them diverge.

Parity extends to interaction, not just paint: one Adjust row component
(`DesktopAdjustRow`) and one mobile row (`AdjustSliderRow`) run the same
`useSliderScrub` model, the per-field reset uses one i18n key, the compare
drag state is one rule, and a press feels the same on both surfaces. When a
row grows a new affordance, add it to the shared model rather than to one
viewport.

## 7. Do's and Don'ts

### Do:

- **Do** use the scoped, tinted OKLCH neutral roles for the landing and `/raw`.
- **Do** reserve Lab Green for primary action, export-safe states, and active guardrail states.
- **Do** use real image material when talking about RAW, preview, LUTs, compare, or export.
- **Do** explain unsafe states with direct copy: unknown LUT contract, unsupported source, unsupported output, or export not reproducible.
- **Do** use rails, numbered rows, chips, and hairlines to explain workflow sequence.
- **Do** keep product controls denser than marketing sections while retaining the same colors, typography, and safety language.

### Don't:

- **Don't** mimic DaVinci Resolve with dense dark panels, nodes, scopes, and unlimited grading controls.
- **Don't** reach for the generic AI-slop patterns: hero metrics, identical icon cards, centered template stacks, purple gradients, gradient text, decorative orbs, side-stripe accents, pure black or white, template or component-gallery leftovers. `docs/ANTI_AI_SLOP_GUARDRAILS.md` holds the full list and the pre-ship check. Two have scoped exceptions here: the workspace chrome's glass (§6) tints the controls on the photo and stays inside `/raw`, and the export footer's top-edge `lf-green` ready-stripe (§6) is a state cue tied to a runtime fact, not a card ornament.
- **Don't** style the tool as category-reflex navy or black. The workspace slate is `oklch(0.064–0.12, c≈0.006)`, a near-neutral with a faint cool cast.
- **Don't** silently render mismatched gamma, log, gamut, or LUT output choices.
- **Don't** drift the brand and the workspace chrome apart. Both must keep `lf-green` as the only ready/focus accent, `lf-rose` as the only destructive accent, Geist Sans as the only sans family, and the same rounded scale.
- **Don't** break the §6 chrome rules: Inset Hairline, Cool Lift, Borderless Track, and Primitive Color Agnosticism.
