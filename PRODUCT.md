# Product

## Register

product

## Users

LumaForge serves photographers, creators, and camera hobbyists who shoot RAW and work with looks: camera looks, film recipes, LUTs they bought or made.
They want to see a look on their own RAW photos, keep the looks they trust, and carry a look to where they shoot and edit, such as a LUMIX camera or Camera Raw.
They want this without account setup, application installation, native helpers, license activation, or cloud upload, and they want to know how closely a camera or editor file reproduces the look before they rely on it.

Secondary users are technically curious photographers and look authors who understand LUTs enough to bring their own `.cube` files or author a recipe, but not enough to want every color-management failure mode exposed as a free-form node graph.
Agents and scripts reach the same looks through the `lmfg` CLI and the `lmfg-mcp` server.

## Product Purpose

LumaForge is the reference implementation and compiler for photographic looks.
A look declares its input color domain, its SDR output, and its HDR rendition when its contract supports one.
It has an identity hash, its provenance, and reference renders.

Four verbs work the same way in the browser app, `lmfg`, and `lmfg-mcp`:

- **Ingest** resolves a `.cube` LUT, a Camera Raw `.xmp` profile, or a LumaForge `.json` recipe into a look with a confirmed color contract.
- **Apply** renders a RAW through scene-linear color and the look to a full-resolution SDR JPEG, or one that also carries an HDR gain map, recorded in a hashed render manifest.
  Apply fails closed when the runtime cannot reproduce the declared pipeline.
- **Compile** emits camera and editor files (a LUMIX `.CUBE`, a Camera Raw `.xmp` profile) and measures their fidelity against the look's reference render.
  Each target labels or refuses its output by its fidelity thresholds.
- **Verify** checks a camera or editor file against a look, against the report it was compiled under or measured afresh.
  `lmfg` also verifies render manifests and replays recorded renders.

The RAW lab (`/raw`) is where a look is applied in the browser: one RAW file, a preview, the look, a compare, and a full-resolution JPEG.
It also holds the browser's look library, recipe authoring, compile, verify, and the delivery of a compiled file to a camera card.

The product is not trying to replace DaVinci Resolve, Lightroom, Capture One, or a full RAW development cockpit.
Professional tools are designed to obey the operator, even when gamma, log curve, gamut, and LUT output are mismatched.
LumaForge narrows the workflow so ordinary users can get a good straight-out result without accidentally building an invalid color pipeline.

For camera-log LUTs, the product expectation is scene-referred preview and export: RAW enters a standard scene-linear space, is transformed into the LUT's declared input gamut and transfer, then returns through the declared output contract before final photo output.

Success means a user can open the lab in a modern browser and see the active look on a bundled reference scene before any photo is open.
They can add a look file or try a catalog entry, confirm its contract, and keep the look in the browser's look library.
They can drop a single RAW file, see a useful preview quickly, compare original and processed output, and export a full-resolution JPEG when the source and graph can be reproduced safely.
They can compile a kept look for a LUMIX camera or Camera Raw, see how closely the file reproduces the look before taking it, write a LUMIX file to a card, and later verify a file against the look it came from.
A look has the same identity in the browser and in `lmfg`, and a file compiled in Chromium has the bytes `lmfg` compiles.

On a phone the same workflow stays photo-first rather than becoming a smaller desktop: the editing tools sit in a bottom dock, compare is a lens on the photo, Export is an action in the top bar, the looks the user keeps open in a sheet over the photo, and the More menu offers only actions and facts that are real for the loaded file.
An interrupted export is never resumed or restarted on its own; the next export the user starts simply takes a safer plan.

## Brand Personality

Calibrated, protective, photographic.

The brand should feel like a quiet print lab with a very good color technician behind the counter.
It is precise without being cold, approachable without becoming playful, and opinionated without sounding condescending.
It should give users confidence that the pipeline is doing the careful work they would otherwise have to understand themselves.

## Anti-references

- Do not mimic a professional grading-suite interface with dark panels, dense node graphs, scopes, and unlimited knobs.
- Do not use generic SaaS landing-page patterns: hero metrics, repeated icon cards, purple gradients, or centered template stacks.
- Do not hide behind glassmorphism, bokeh, decorative blobs, or vague “AI-powered” visual language.
- Do not present unsafe freedom as a feature.
  The product advantage is fewer dangerous choices, not more exposed controls.
- Do not leave template-era attribution, placeholder copy, or component-gallery content on product-facing surfaces.

## Design Principles

1. Guardrails over knobs.
   Every control should prevent an avoidable color-science mistake or make the pipeline state clearer.
2. Show the image, then show the contract.
   Visual comparison sells the value, but the contract rail explains why the result can be trusted.
3. Browser-local is a product promise.
   Copy and UI should reinforce no upload, no account, no native helper, and no license friction.
4. Fail closed with plain language.
   If export is unsafe or unsupported, say what boundary failed rather than silently changing resolution or color intent.
5. Editorial confidence, tool restraint.
   Marketing surfaces can be bold and photographic; product surfaces should inherit the same palette, typography, and contract language while keeping density useful.

## Accessibility & Inclusion

Target WCAG AA contrast for all production UI.
Do not encode safety state with color alone; pair color with text, icons, or disabled-state explanations.
Respect `prefers-reduced-motion`; use motion as light orientation, not as a requirement to understand the workflow.
Keep buttons and drop targets large enough for touch when the browser and source file workflow allow mobile use, while making a desktop browser with WebGPU the supported baseline; browsers without WebGPU fall back to the slower CPU preview.
