# Rendering accuracy audit

This audit compares the renderer with `c597ea2^` and the supplied manual ZIP.
It uses source, coordinates and functional tests. No browser automation,
rendered screenshots or visual acceptance testing was performed.

## Confirmed causes and corrections

1. The migrated shader and object overlay used `[1-v, 1-u]` for diagonal
   reflection. In top-left image coordinates the required inverse is `[v, u]`,
   applied after undoing horizontal and vertical flips. The original shader's
   signed coordinates and repeating texture wrap yield exactly that result.
   Thus every diagonal combination had the wrong orientation, even when its
   GID resolved successfully. Native SVG decoding was not the source of that
   reflection error.
2. Tile objects were collected out of their layers and drawn above every tile
   layer. This flattening also existed in the original viewer, but cannot
   preserve the richer snapshot's interleaved decoration/terrain layers. Both
   tile layers and tile objects now enter a single painter-ordered WebGL draw
   sequence. Texture identity never changes drawing order. Object layers honor
   index/topdown ordering, visibility and opacity.
3. The original cell loop interleaved layers per cell and traversed columns
   first. The draw sequence now completes each layer in its declared render
   order and uses its own width for row-major indexing. Offsets, tile-object
   alignment, explicit object size and clockwise anchor rotation are retained.
4. The GID mask cleared only three flags. It now clears all four reserved high
   bits, including the unused orthogonal hexagonal-rotation flag. Firstgids and
   local IDs are validated; a tile must belong to the greatest firstgid not
   exceeding its stripped GID. Sparse IDs are looked up by ID, never index.
   The actual archive's exact image lookups were already correct; this is
   additional protection, not the cause of its visible tile orientation errors.
5. The transparent WebGL canvas used source-alpha multiplication for alpha as
   well as RGB, squaring source alpha before later canvas compositing. Separate
   RGB/alpha blend factors now preserve source-over alpha at transparent edges.

## Geometry and asset checks

The original scale is retained: one 512-pixel grid cell occupies 384 world
units. Tile-layer geometry does not inherit SVG raster dimensions. All tile
images actually used in this release's tile layers are square. Non-square
artwork occurs in tile objects, which use explicit object dimensions rather
than square cell dimensions. Every tileset image's viewBox aspect ratio agrees
with its declared image dimensions. SVGs continue through native browser
image decoding, preserving clipping, groups and reusable elements.

Tiled's own `CellRenderer::render` in `src/libtiled/maprenderer.cpp` was also
checked for non-square diagonal geometry. It exchanges rendered width/height
with bottom-left compensation; tile offsets scale with the rendered image.
The shared geometry now follows those rules. No diagonal tile objects in this
snapshot have unequal width/height, so that case is verified by an asymmetric
coordinate fixture rather than a claimed real-map visual check.

Garden's worn-grass object 348, for example, keeps source position
(12666,29299), size 741x515 and rotation 57 degrees. It becomes a 555.75x386.25
world-space rectangle rotating about its bottom-left anchor. Its raw source
coordinates are no longer mutated before terrain command generation.

No image names are used as texture IDs: textures remain keyed by map-global
GID and are replaced/disposed with the selected map's renderer. Exact-path
resolution across every used tile in all registered snapshot maps passed an
independent firstgid/local-ID/image comparison. A sparse fixture with identical
local IDs and filenames in different folders also retains separate images.

## Reproducible cell traces

Run from the repository root:

```sh
node scripts/trace-tile.mjs garden water 47 0
node scripts/trace-tile.mjs garden castle 53 38
node scripts/trace-tile.mjs ant_hell 'cut banks' 13 1
node scripts/trace-tile.mjs br/main transitions 30 15
```

An optional final argument selects a registered version ID. Output includes
map/layer/cell, unsigned raw GID, flags, tileset path, firstgid, local tile ID,
full image path, image dimensions, world quad, rotation, opacity and all four
UV corners. The trace uses the same pure geometry functions as rendering.
Independent tests separately validate those functions' transform semantics.

| Map/layer/cell | Raw GID | Tileset / firstgid / local ID | Image | World quad (x,y,w,h) |
| --- | --- | --- | --- | --- |
| Garden water (47,0) | 1610612796 | garden / 1 / 59 | water_c_0.svg | 18048,0,384,384 |
| Garden castle (53,38) | 3758096569 | arena / 153 / 32 | castle_tl_0.svg | 20352,14592,384,384 |
| Ant Hell cut banks (13,1) | 2684354561 | ant_hell / 1 / 0 | ant_hell_shelf_l.svg | 4992,384,384,384 |
| br/main transitions (30,15) | 2684355003 | jungle / 352 / 91 | grass2_t_0.svg | 11520,5760,384,384 |

For Garden castle (all three flags), the old erroneous inverse maps output
corners TL/TR/BL/BR to source TL/BL/TR/BR. The corrected inverse maps them to
BR/TR/BL/TL. The image and world coordinates do not change.

## Extraction cross-check and remaining uncertainty

The adjacent client asset tree contains older standard Tiled maps with gzip
layers and the historical global tileset. Comparing resolved image basenames
and flip flags (rather than numerically different GIDs) gives exact cell-for-
cell matches for Garden grass, sand, pavement and water, and Ant Hell
background. This checks row-major placement and flags across those layers.

Garden dirt/castle and Ant Hell dirt contain differences; the old tree lacks
br/main. The adjacent files have not been established as the same game build.
There is no accessible same-build original palette representation or private
extractor source to independently prove multi-character base-57 index decoding
for every layer. Structural validation and the matching layers support the
extracted data, but do not establish complete extraction fidelity. No
extraction defect was conclusively identified. The supplied ZIP is unchanged.

## Manual acceptance

Inspect Garden's water/stone edges and layered decorations, Ant Hell's cut
banks, and br/main transitions. Check rotated/non-square objects, layer
occlusion, transparent edges, pan/zoom, disabling overlays, version/map
switching, warps and a legacy map. Automated coordinate tests cannot establish
visual correctness; manual acceptance remains required before committing.

## Files changed in this rendering pass

- `src/lib/tilegeometry.js`: shared inverse UV, object geometry and painter commands.
- `src/lib/renderer.js`: shared terrain/object drawing, rotation, opacity and alpha.
- `src/lib/tiled.js`: preserve tile objects in source coordinates.
- `src/lib/archive.js`: four-bit GID mask, provenance and tileset ownership checks.
- `src/components/MapCanvas.jsx`: use shared object rendering and retain overlay toggle.
- `tests/manual.test.mjs`: independent transforms, exact image resolution, sparse IDs,
  painter order, offsets, rectangular objects, source-coordinate preservation and traces.
- `scripts/trace-tile.mjs`: development-only cell trace CLI.
- `docs/rendering-audit.md`: findings, evidence, limitations and manual checks.

The approved rendering/UI/mob-artwork corrections are preserved in baseline
commit `357a67d7acb20af49ab077a011b6a65218fab616`. Later performance work is
separate and documented in [the performance audit](performance-audit.md).

Validation at completion: 20 functional tests passed; production build and its
manual archive validation passed (30 snapshot maps, ZIP integrity and 79 local
mob SVGs). The build retains its large-chunk warning. ESLint passed with three
existing React hook warnings and no errors. `git diff --check` passed.
