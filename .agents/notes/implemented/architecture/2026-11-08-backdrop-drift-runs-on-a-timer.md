# Agent Note: The backdrop drift runs on a 4 Hz timer, not a CSS animation

Status: implemented

## Problem

The app frame painted two soft colour pools on a viewport-sized `::before` and moved them with `animation: ta-backdrop-drift 48s ease-in-out infinite alternate`. The pools travel 3 % of the frame in 48 s, about 0.9 CSS pixels per second, so the animation is closer to "almost still" than to motion — but CSS animations advance on every display refresh. On a 165 Hz panel that is 165 repaints of a 1484×839 layer per second. On top of that, every surface that samples the backdrop through `backdrop-filter` re-samples it on each of those frames: on the liquid-glass build this branch's history contains, five surfaces (`4 × frost` message bubbles plus the `lens` composer) sat over the layer, so each drift step invalidated the blurred, displaced artwork each of them drew.

Measured on the real session "Mejoras al simulador" (1440×900 at device-pixel ratio 2, Chrome on the Intel Arc iGPU, per-PID CPU over the whole browser tree and `GPU Engine` 3D utilisation) on that glass build:

| State | GPU-3D | CPU of one core |
|---|---|---|
| drift animation + glass | 79 % | 80–91 % |
| drift paused + glass | 1 % | 1 % |
| drift animation, glass off | 55 % | 47 % |

The drift was the entire idle cost; the glass only paid for it because the drift kept invalidating its backdrop. The static layers and the dot canvas contributed nothing at rest — the dots already schedule no frame while the pointer is outside.

## Decision

`BackdropDrift.tsx` owns the pools on a real element (`.driftLayer`) and moves it from a quarter-second `setTimeout` loop, four updates a second instead of one per refresh. Three properties keep that cheap:

- **No `scale` in the loop.** The layer overhangs the frame by `inset: -2%`, so the travel never exposes an edge; the old `scale(1.04)` on every keyframe made each step a resample rather than a blit.
- **Whole device pixels.** Each translate is rounded to the device-pixel grid, so the compositor can blit the layer instead of filtering it. At four updates a second the step is a quarter of a CSS pixel — finer than the motion can show.
- **Idle when it does not matter.** The loop stops while the document is hidden and never starts under `prefers-reduced-motion: reduce`; the pools keep the position they reached, so the artwork stays and only the motion goes. The frame's `ResizeObserver` re-reads the layer size instead of recomputing it per step.

The CSS keeps what is static: the layer's gradient background and the dot canvas. The `:has()` rule that paused the animation while a menu was open is gone; at four updates a second a menu's blur re-samples cheaply enough not to need it.

`easeInOut` reproduces the CSS curve with four fixed Newton steps on the progress axis, matching the old `ease-in-out` travel so the two builds remain visually comparable.

Measured with the same instruments on that build after the change: **2–3 % GPU-3D and 2–4 % CPU of one core** for the whole browser tree, 486 MB of GPU memory against 625–635 MB, and 1.5–1.6 % of one core in the GPU process — the drift itself, over a 1.0–1.4 % floor measured with the driver stopped.

## Alternatives considered

**Keep the CSS animation and slow it down.** Rejected: any running CSS animation on a viewport-sized layer repaints per refresh regardless of how slowly it moves; the cost is the refresh rate, not the distance.

**Keep the animation and pause it while a menu is open.** Rejected as insufficient: idle — no menu, no pointer — was the expensive state, and `:has()` cannot express "nobody is looking closely".

**`requestAnimationFrame` with a time gate.** Rejected: `requestAnimationFrame` wakes the renderer 165 times a second to decide it has nothing to do, which reintroduces most of the main-thread cost the timer removes.

**Sample at 8 Hz or 2 Hz.** 8 Hz measured 1.8–4.5 % of one core in the GPU process against 0.9–2.6 % at 4 Hz; 2 Hz starts to show as discrete jumps when the sweep reverses. 4 Hz sits below the motion's own resolution and costs roughly a quarter of what the 8 Hz prototype did.

**Animate a smaller element instead of the frame-sized layer.** Rejected: the pools are radial gradients that fade to transparent over most of the frame, so their painted area, and the area a `backdrop-filter` re-samples, stay the same.

## Consequences

Idle cost drops by roughly two orders of magnitude on the GPU and one on the CPU, with the artwork and the motion unchanged to the eye. The trade-off is that the drift is now scripted state: it lives in React's effect lifecycle, needs its own event listeners for visibility and reduced motion, and its position is not reconstructable from CSS — replaying a session does not carry it, which is acceptable for decorative background paint.

The motion is sampled, so it can be raised or lowered by one constant (`TICK_MS`) without touching the artwork; that is now the knob for trading smoothness against compositor work.

`packages/client/ui-layout/tests/backdrop-drift.client.spec.tsx` pins the curve, the sampling, the device-pixel snapping, the hidden-document and reduced-motion gates, the resize re-read, and the unmount cleanup. The package's source is outside the per-file coverage gate (`vitest.config.ts` excludes `packages/client/ui-layout/src/*`), so those tests are behavior evidence rather than a coverage threshold.
