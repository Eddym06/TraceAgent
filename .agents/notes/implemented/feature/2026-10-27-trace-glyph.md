# Agent Note: the TraceAgent glyph as logo, loader, beam and progress meter

Status: implemented

## Problem

The product mark was a placeholder (a gradient tile with a chevron), and three places still carried the upstream product's identity: `BrandWordmark` drew its whale and its name as vector paths, the boot page printed `HARNESS`, and the website wordmark was the same artwork. The owner supplied a real glyph: one stroke that leaves a wake, crosses itself in an infinity-shaped loop and ends as a rocket. It was a standalone HTML page with a class that animated four behaviours (logo, loader, beam, progress), ran its own `requestAnimationFrame` loop per instance forever, repeated its 21 KB of base64 textures in every layer of every instance, and measured the paths through the DOM, so it could not run in jsdom, on a server or in a script.

## Decision

`ui-primitives/src/brand/` holds the glyph as data, a pure engine and a thin renderer, so a later change touches one layer.

- **Data.** `glyph-geometry.ts` (outlines, spines, stroke widths, neck, view box) and `glyph-textures.ts` (one shaded WebP per piece) are imported once from the artwork and contain nothing else.
- **Engine, no DOM.** `glyph-path.ts` flattens the spines (only `M` and `C`) into arc-length tables; `glyph-layout.ts` places trail, loop and body along one band; `glyph-model.ts` turns a mode and a time into a `GlyphFrame` (inked window, rocket, head, eraser, beam). Every mode is a pure function, and the browser's `getTotalLength` is not used, so the same numbers come out in jsdom, in server rendering and in the asset generator.
- **Renderer.** `TraceGlyph` draws the markup; `glyph-driver.ts` writes a frame to the few animated elements (`data-glyph-*`) without going through React. Each spine is written once and masks reference it with `<use>`. A `static` glyph renders none of the reveal, eraser, beam or head machinery.
- **One clock.** `glyph-clock.ts` serves every glyph from one animation loop that stops with the last subscriber and pauses while the tab is hidden; each glyph also stops when it leaves the viewport. `logo` stops itself when it settles, `progress` needs no clock, `prefers-reduced-motion` shows the finished mark (progress is data and ignores it).
- **Two variants.** `rich` paints the shaded artwork (a Blob URL shared by the page, a data URI where there is no browser); `flat` paints one gradient through the same outlines, so animation and erasing work the same. `auto` uses `rich` only on dark surfaces from 64 px up, because the artwork is lit for dark and turns to mud when small. Below 56 px the flat glyph is thickened with `feMorphology` so a 24 px mark stays legible.
- **Palettes are a registry** (`glyph-palettes.ts`): tone map, flat gradient, head, beam and icon surface per `dark`/`light` tone. `original` and `neutral` ship; `registerGlyphPalette` adds more. The palette and the tone follow `<body data-ta-glyph-palette>` and `<body data-ds-dark-theme>` through one shared `MutationObserver`, or a prop.
- **Compatibility.** `TraceAgentMark` keeps its `size`/`className` contract and renders the glyph in a square box, so every slot owner and fallback that drew a square icon still does; it also accepts the glyph's optional props. `FishLogo` and its constants are untouched. `BrandWordmark` keeps its props and now draws the glyph plus the name as text fitted with `textLength`.
- **Wiring.** The hero draws the glyph once when it appears; the activity pill shows the loader while a turn runs and the static glyph when it ends (pending and error keep their coloured sparkle); the boot page says `TraceAgent`.
- **Assets.** `scripts/gen-brand-assets.ts` writes the web and website favicons and the website wordmark from the same components, and renders `icon.png` (1024, rich) and `icon.ico` (16 to 256) through a Chromium-family browser over the DevTools protocol, so each small icon is drawn at its real size. `scripts/brand-assets.lock.json` records a hash of the SVG every icon plan produces; `verify-brand-assets` (and its spec) fails when the artwork or the render code changes without regenerating.

## Alternatives considered

**Ship the glyph as a plain SVG file.** Rejected: the loader, beam and progress modes are the point, and they need the geometry as data.

**Keep `getTotalLength`.** Rejected: it cannot run in jsdom or in a script, so no mode could be tested and the generator could not render markup.

**One animation loop per instance, as in the artwork.** Rejected: a long conversation would keep one loop per mounted glyph alive indefinitely.

**Shrink the 1024 px icon for the small ICO sizes.** Rejected: the glyph's strokes are thin, so a 16 px shrink is a smear; the small sizes use the thickened flat glyph.

**A raster library for the PNG and ICO.** Rejected: a browser is already a dev prerequisite, and a 60-line CDP client avoids a native dependency.

**Replace `FishLogo`.** Not done: it stays exported and unchanged until nothing imports it; removing it is a separate change.

## Consequences

The default palette is `original` (cyan to violet), the colour of the reference `glifo.html`, on light and on dark surfaces. It was `neutral` (graphite and platinum) on dark surfaces until the owner pointed out that the app's mark did not look like the reference: the greyscale texture put its darker parts close to the dark surface, so at hero size the mark read as its bright rocket alone. `neutral` stays registered and is chosen with a prop or `<body data-ta-glyph-palette>`. The hero headline still wears the teal gradient, so the two read as different families; changing either is one attribute or one registry entry. At 16 px the mark is recognisable but not detailed. The rich variant is for dark surfaces only; on a light surface the flat variant is used. A `useLayoutEffect` warning appears when React 18 renders the glyph on a server; the asset generator filters it.

## Testing

The pure engine is sampled per mode (draw, hold, erase, rest, loop, reduced motion, progress bounds). The renderer is tested for variants, palettes, ids, accessibility, thickening, mask-free static markup, clock subscription and teardown, viewport gating, replay by key and the driver against missing elements; the generator's spec checks determinism, no other product name in any SVG, ICO and PNG structure and the lock. `packages/client/ui-primitives/src/brand` is at 100 % statement and branch coverage. The sidebar snapshot and the brand-official spec were updated for the new mark; no web golden embeds the mark's markup.
