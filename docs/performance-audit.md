# Performance audit and manual profiling

Approved rendering/UI/artwork baseline: `357a67d7acb20af49ab077a011b6a65218fab616`
(`fix: restore original UI and correct multi-tileset rendering`). Baseline
validation and all 20 functional tests passed before that commit. Optimization
changes are intentionally uncommitted pending manual acceptance.

## Verified bottlenecks

The baseline renderer scanned every map command every frame, called WebGL once
per visible command, and changed texture bindings whenever adjacent commands
used different artwork. It already built geometry only on renderer creation;
its buffer uploads were small, but per-tile uniforms/API calls dominated the
submission count. WebGL alone did not batch that work.

The baseline MapCanvas continuously requested frames while idle. Each frame
cleared/composited the main, terrain, overlay and tooltip canvases, traversed
interactive objects and performed Path2D hit tests. HUD React state updated
every fifth frame; camera persistence ran every two seconds even when the
camera had not changed. Warps allocated new circular Path2Ds on each frame.

Map selection did not redownload the active ZIP, but every selection parsed
TMJ and TSJ JSON, recreated scaled object metadata/Path2Ds, rerasterized all used
SVGs and recreated the renderer/context/textures. Only ZIP text strings were
cached, without a byte budget. The refreshing overlay obscured the viewer even
for ordinary map navigation.

The supplied snapshot has 79 non-tile objects in Garden and 81 in Shipwreck;
its thousands of decorative tile objects are terrain drawing commands, not
interactive spawner overlays. Those two categories must not be conflated.
Shipwreck uses more distinct tile artwork than Garden, even though Garden has
more drawing commands in this snapshot. Browser profiling is still needed to
quantify GPU fill rate and overlay CPU time on each device.

## Reproducible source/submission profile

Run `npm run profile:maps`, or pass map IDs, for example:

```sh
npm run profile:maps -- garden shipwreck br/main
```

The tool reads the actual registered ZIP and runs the actual renderer against
a recording WebGL API. It does not compile shaders, render images, decode SVGs,
measure a GPU or estimate browser FPS. Node preparation timings are explicitly
labelled and are not interactive frame times.

| Map | Grid | Baseline full-view draws | Instanced full-view draws | Baseline texture binds | Array binds | Artwork estimate |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Garden | 121x121 | 28,548 | 33 | 18,095 | 1 | 20.50 MiB |
| Shipwreck | 116x56 | 20,993 | 24 | 11,886 | 1 | 28.00 MiB |
| br/victory | 8x8 | 156 | 4 | 101 | 1 | 5.75 MiB |

At the scripted 1200x800 world-unit detailed viewport, Garden submits six
batches/5,425 instances, Shipwreck seven/6,478. Batches conservatively include
some offscreen instances; the GPU clips those primitives. CPU culling queries
batch bounds instead of scanning every tile. Repeating an unchanged terrain
viewport issues zero further terrain draws/uploads. Per-command bounds-visible counts can be requested separately in the dev
console; rotated-object AABBs can conservatively include invisible corners.

## Changes and preserved rendering contract

- WebGL2 instancing uses one static instance buffer per retained map. Instances
  contain the approved world quad, cosine/sine rotation, opacity, array layer
  and flip flags. The approved inverse UV function is shared with the shader.
  Moving affine flips into vertex UVs preserves interpolated sampling.
  Cached viewport pixels use an explicitly preserved WebGL drawing buffer;
  pointer-only frames never depend on the default disposable backbuffer.
- Equal-sized images are uploaded to texture-array pages. This avoids atlas
  padding, bleeding or rescaling. Page depth respects MAX_ARRAY_TEXTURE_LAYERS
  (at most 256) and a 64 MiB per-page target; image dimensions are checked
  against MAX_TEXTURE_SIZE. Nearest filtering and alpha blending are retained.
- Only consecutive commands on the same page and with the same object-toggle
  category are batched, at most 1,024 instances per batch. Layers and instances
  never sort by texture. Non-square/rotated artwork, visibility, opacity and
  painter order use the approved geometry functions.
- A 4,096-world-unit spatial grid indexes conservative batch bounds. Rotated
  bounds include all four corners; query padding includes pixel-rounding edges.
  Oversized entries use an overflow list rather than thousands of buckets.
  Query results restore original order.
- Interactive overlays have a separate index with polygon minima/maxima,
  including negative coordinates, point radii and stroke padding. Offscreen
  overlays are skipped; bounds reject impossible pointer hits before Path2D.
  Warp paths, custom-property lists and hovered mob frequencies are cached.
- RequestAnimationFrame draws on invalidation and continues only while camera,
  cursor, fades or warp holds animate. The camera snaps exactly at its settling
  threshold, preventing later pointer input from nudging cached terrain.
  Settings, resize/DPR-related window resize, asset arrival and context
  restoration invalidate the frame. No interaction/settings are disabled.
- Camera storage writes require changed state and occur at most every two
  seconds during animation, on settling and on leaving a map. Camera state is
  restored per version/collection/map when revisiting. Warp targets take
  precedence over saved camera positions.
- High-DPI behavior and the existing half-resolution setting are preserved.
  No silent DPR cap, overlay disablement, mipmap or reduced-resolution LOD was
  introduced. Instancing first removes the demonstrated submission bottleneck;
  terrain chunk textures/LOD are deferred until real GPU profiling justifies
  their additional memory and seam risks.

The single active MapCanvas keeps one context/program across map/legacy-map
switches. A GPU bundle is keyed by version plus full map path, so it can still
be reused after its parsed CPU map was evicted and recreated. Leaving the map
view or loading another version releases that renderer; CPU/archive caches
remain bounded in the application. Context loss pauses WebGL work; restoration
rebuilds the active GPU resources from retained CPU assets.

## Cache limits and eviction

| Cache | Limit | Identity / eviction |
| --- | --- | --- |
| ZIP providers | 2 versions, 48 MiB estimated | Version ID; ZIP bytes plus 10 MiB reserved per provider for text/TSJ caches; provider disposed on LRU eviction |
| Provider text | 1,024 entries / 8 MiB each | Full path within provider; oversized individual text is returned without retention |
| Provider TSJ JSON | 64 entries / 2 MiB each | Full path within provider; oversized JSON not retained |
| Parsed maps | 3 maps / 64 MiB estimated | Version + full map path; includes JSON/object estimate and all images pinned by that map |
| Decoded SVG canvases | 512 entries / 64 MiB | Version + full image path + raster dimensions; concurrent identical decodes share a promise |
| GPU map bundles | 2 maps / 96 MiB estimated | Version + full map path; deletes textures and instance buffers on eviction |

The decoded-image and parsed-map budgets conservatively count shared images
in both caches. Evicting a decoded cache entry drops its reference rather than
destroying a canvas still used by a retained map. Parsed-map eviction releases
Path2D/metadata references; garbage collection performs CPU reclamation. GPU
eviction explicitly deletes handles, and unmount disposes the remaining
buffers, arrays, shader program, VAO and context. Space is reserved before a
new GPU upload to avoid retaining three complete bundles during replacement.

One working parsed map/GPU bundle or archive may exceed its target by itself;
in that case it is the sole retained entry in that cache. Active views and
in-flight preparation can temporarily own assets outside the retained cache;
keeping the current map visible during preparation requires that overlap.
The estimates exclude
driver overhead, opaque Path2D allocations, mob icons and high-DPI canvas
backing stores. These are retention budgets, not claims about total browser
memory. Existing ZIP/file/cell validation limits remain in force.

Version IDs are immutable asset identities. Publish a new version ID when
snapshot contents change. Replacing an archive in place while the page is open
requires a reload; there is no persistent IndexedDB/service-worker cache.
Cancelled selections cannot replace the active map. Clearing caches invalidates
in-flight work so late results cannot repopulate disposed caches.

## Browser profiling and acceptance

Use the Vite development server; no performance widget is added to the UI.
After opening a map, inspect these console values:

```js
__florrMapsPerf.frame
__florrMapsPerf.renderer
__florrMapsPerf.inspectVisible()
__florrMapsPerf.assets()
__florrMapsPerf.archives()
```

`frame` reports CPU callback time, terrain submission time, overlay/tooltip CPU
time, hit-test count, visible overlay count, backing-store pixels, DPR and
whether animation will continue. `renderer` reports draw calls, texture binds,
submitted instances, batch counts, image/page counts, texture estimates and GPU
cache counters. `inspectVisible()` explicitly scans the current commands to
report per-command bounds-visible tile/object counts; do not poll it every frame while
benchmarking. Counters describe the last rendered frame, not per-second rates.
When idle they should stop changing because no frame callback is scheduled.

1. Keep browser/window size, DPR and settings fixed. Open Garden, Shipwreck and
   br/victory. Record a browser Performance trace while zooming fully out,
   panning, hovering spawn polygons and holding a warp. Separate scripting,
   paint/compositing and GPU/device limitations where the tools expose them.
2. Compare default overlays with the same overlays on the baseline. Verify all
   zone shapes, tooltips, mob icons, checkpoints, warps, Alt preview and settings.
   Do not disable overlays to claim a default-settings speedup.
3. Stop input for several seconds: map frame callbacks should stop. Move the
   pointer: overlays update, while `cachedTerrain` is true for a settled camera.
4. Switch Garden → Shipwreck → Garden. Map-cache hits should increase; no new
   completed ZIP request should appear in Network, SVG decoding should be
   reused and the GPU bundle should hit. Visit more maps to exercise eviction.
   Return to the original map and confirm its camera is restored.
5. Switch versions and legacy collections; inspect exact tiles, historical
   artwork, warp destinations, previews, downloads and share URLs. Older CPU
   assets may be reused but must retain their own version identities. A dev
   StrictMode startup can show a cancelled initial request; distinguish that
   from repeated completed downloads.
6. Drag the logarithmic slider from minimum to maximum; use wheel, pinch,
   keyboard +/- and both existing buttons. Confirm percentage/slider agreement,
   expected center/anchor behavior and no map reload. On a narrow mobile viewport
   confirm both buttons, slider thumb and percentage fit without clipping.
7. Inspect chunk/batch boundaries, non-square/rotated decorations and translucent
   edges at several zooms. Validate that disabling overlays still hides tile
   objects as before and that toggling back requires no map reload.
8. Compare a local production preview as well. Production retains the existing
   obfuscator, whose control-flow/debug-protection transformations differ from
   dev code; its runtime cost has not been measured in a browser here.

Instrumentation is enabled only by the Vite DEV guard. No browser automation, screenshot comparison, real GPU benchmark or
visual acceptance was performed during implementation. Browser-measured FPS,
actual driver texture memory and device-specific fill-rate limits remain
uncertain. The existing production large-chunk warning remains.

## Files

Changed: `package.json`, `src/App.jsx`, `src/App.css`,
`src/components/MapCanvas.jsx`, `src/lib/archive.js`, `src/lib/renderer.js`,
`src/lib/settings.js`, `src/lib/tiled.js`, `tests/manual.test.mjs`, README/HELP
and audit documentation.

Added: `src/lib/assets.js`, `batches.js`, `cache.js`, `frames.js`,
`performance.js`, `spatial.js`, `zoom.js`; `scripts/profile-maps.mjs`,
`scripts/lib/recording-gl.mjs`; `tests/performance.test.mjs` and this audit.


WebGL API contracts consulted: [instanced drawing](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/drawArraysInstanced),
[texture-array subimages](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/texSubImage3D)
and [preserved drawing buffers](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/getContext#preservedrawingbuffer).

## Verification results

- `npm test`: 35/35 passed. Covers spatial boundaries/oversized bounds, preserved
  painter order, all flip combinations, rectangular/rotated geometry, stable
  version/full-path identities, cache hits/eviction, GPU disposal/restoration,
  cancelled preparation, zoom conversions, coalesced invalidation and idle sleep.
- `npm run validate:manual`: passed for the registered ZIP's 30 maps and ZIP
  integrity, plus all 79 bundled local mob SVGs.
- `npm run lint`: no errors; two existing React hook warnings in App/FileBrowser.
- Root production build: passed.
- `/maps/` production build: passed using
  `npm run build -- --base=/maps/ --outDir /tmp/florr-map-performance-subdir`.
- Static artifact checks: entry JS/CSS URLs and font references resolve under
  both bases; delivered ZIPs and six archived maps are byte-identical to public
  sources; local mob 92 and the legacy tileset are present.
- Additional `br/main` source profile: 5,136 baseline draws become nine instanced
  draws and one array bind; its image working set is approximately 53 MiB.
- `git diff --check`: passed. Snapshot ZIPs, legacy assets, archived maps, bundled
  mob artwork and the approved geometry module have no optimization diff.
- The extractor remains absent/ignored, with no tracked file or reachable
  commits for its path. No optimization changes were staged, committed, pushed
  or deployed.

This shared Windows/WSL checkout's builds used the existing temporary Linux
native-tool overrides:

```sh
NODE_PATH=/tmp/map-archive-native/node_modules \
ESBUILD_BINARY_PATH=/tmp/map-archive-esbuild/package/bin/esbuild npm run build
```

No dependencies or lockfiles were changed. Normal native installations can use
`npm run build` directly. Production retains the existing large-chunk warning;
the external temporary output directory also produces Vite's non-emptying
notice. These build checks do not establish browser visual correctness or real
interactive performance.
