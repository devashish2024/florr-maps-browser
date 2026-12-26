# FlorrMapBrowser

**by [VortexPrime](https://ashish.top)**

---

An interactive map viewer for [florr.io](https://florr.io) — explore every biome, zone, and map the game has to offer.

## What is this?

FlorrMapBrowser loads manually registered, versioned ZIP snapshots from this static site. Browse through biomes like Garden, Desert, Ocean, Jungle, Ant Hell, and many more — including Rift maps and hidden zones.

### Features

- **Versioned map data** — Explore registered snapshots and the separate legacy collection.
- **Interactive pan & zoom** — Click and drag to pan, scroll to zoom, middle-click to reset zoom.
- **Difficulty zones** — See mob spawner regions with difficulty levels, density values, and spawn details.
- **Mob tooltips** — Hover over spawner zones to see which mobs spawn there, with sprite previews.
- **Checkpoint visualization** — View checkpoint locations and their level requirements.
- **Tile viewer** — Inspect individual tile assets used to build maps.
- **File browser** — VS Code-style sidebar to navigate between maps and tile assets.

## Developing / Running locally

Install [npm](https://nodejs.org/en/download) and [git](https://git-scm.com/) first.

(i) `git clone https://github.com/devashish2024/florr-maps-browser.git`

(ii) `cd florr-maps-browser`

(iii) `npm i`

(iv) `npm run dev`

## Also check out

| [![FlorrMobNotify Banner](https://mobs.ashish.top/banner.png)](https://mobs.ashish.top) | **[FlorrMobNotify](https://mobs.ashish.top)**<br/>24/7 reliable, centralised website for florr.io **alive mobs**, **rifts**, mobs, **mapcodes** & more features!<br/><br/>[Visit site](https://mobs.ashish.top) · [Join Discord](https://mobs.ashish.top/discord) |

## Credits

- **[VortexPrime](https://github.com/devashish2024)** — Live fetching, bug fixes, and publishing.
- **[nardzy](https://github.com/nardzy)**'s [florr-io-maps repo](https://github.com/nardzy/florr-io-maps) — Original florr.io map viewer logic. (most of the logic is same as his code)

### Inspiration

This project is based on [nardzy's florr-io-maps](https://github.com/nardzy/florr-io-maps) and inspired by the [florr.io map viewer on Glitch](https://florr-io-map-viewer.glitch.me/). (the map viewer on glitch is dead; that's why I made this.)

---

Built with React and Vite. Map data belongs to florr.io.
## Adding a new map version

The application serves manually registered ZIP snapshots entirely from this static
site. It does not fetch maps, tiles or mob textures from florr.io at runtime.
Map snapshots are generated using a privately maintained extraction utility.
The utility and its source code are not distributed with this repository.

1. Generate a snapshot with the privately maintained extraction utility after
   ensuring the intended game build has loaded.
2. Verify that its extraction report contains zero missing references.
3. Move the generated `YYYY-MM-DD-<full-build-hash>.zip` into `public/manual/`
   without extracting or renaming it.
4. Add its complete filename stem as an entry in `public/manual/versions.json`.
   `date` is the UTC extraction date. `label` is the short displayed label;
   `gameBuild` records the full build hash.
5. Update the explicit `latest` field only if publishing a new default.
6. Run `npm run validate:manual` (Node.js and Python 3 standard library required).
7. Run `npm test` and `npm run build`.
8. Commit and deploy normally.

Archives contain `maps/**/*.tmj`, `tiles/**/*.tsj` and their referenced SVGs.
Other extracted folders, including `unnamed-inline-svg/`, are preserved. References
resolve relative to the containing TMJ/TSJ; directory names and case matter.
The renderer supports finite orthogonal maps, image-collection tilesets, numeric
Tiled arrays, flip flags and object sprites. Group/chunk/atlas maps and nonempty
image layers currently produce explicit unsupported-format errors. No base-57
conversion happens in the viewer.

Older archives may be registered without changing `latest`. Different builds on
the same date have different hash-qualified IDs. Never overwrite a published ZIP
with different contents. To remove a version, remove its entry and ZIP together,
and update `latest` if needed. Links to removed versions show an error.

Only the selected ZIP is downloaded. Map artwork is decoded on selection. Share
links contain `version` and `map` query parameters. Browser HTTP caching is used;
there is no persistent extracted-asset database. Revalidate `versions.json` and
serve ZIPs with immutable caching only when their names are immutable. If a new
version is missing, check the manifest and deployed ZIP, then reload/revalidate
HTTP caches. An archive's files are not normal HTTP URLs inside the ZIP.

Validation checks registered archives only; it never discovers/registers versions
or extracts files onto disk. Missing references identify the owning map/tileset.
ZIP limits are 64 MiB downloaded, 128 MiB expanded, 32 MiB per file and 5,000
entries. Maps are limited to four million grid cells. Errors for unsupported
formats require investigation rather than suppressing validation.

## Legacy maps

`public/archived_maps/` remains a separate, unchanged collection. Local legacy
artwork is copied from the adjacent original client asset tree into
`public/legacy/tiles/`. All six maps have verified GID coverage; `a.tmj` and
`battle_royale.tmj` also match that source tree byte-for-byte. Historical visual
fidelity for the other four maps is not fully verified. These maps never borrow
unrelated WASM snapshot tiles. Current biome species lists remain reference
metadata rather than authoritative historical spawn tables. Numeric mob icons are served locally where available; exact missing dependencies
are documented in HELP and the local mob manifest.

## Deployment and acceptance

Vite's `public/` assets are copied unchanged to `dist/`. Set Vite's `base` when
hosting below a subdirectory. Check Garden and `br/main`, flip flags, non-square
tiles, object sprites, warp destinations, previews/downloads, mobile memory and
rapid version changes in a browser. Test both root and subdirectory hosting.
Automated resolver tests do not establish visual rendering correctness.

## Rendering contract and local mob artwork

Tile-layer artwork fills each map grid cell, matching the original viewer:
world tile size is map tile size × 0.75. SVG dimensions and canvas sampling
resolution do not determine tile-layer spacing. Tile objects instead use their
own scaled object width, height, rotation and GID transforms. All tilesets resolve
through the same map-specific GID lookup used by tile inspection.

The original Explorer sidebar and desktop/mobile controls are retained. Version
selection sits inside the Explorer; map/asset previews and downloads use the
selected provider. Legacy notices are contextual, not viewport overlays.

`public/mobs/manifest.json` records local SVGs for all 79 mob IDs in this viewer's catalog. 68 were copied from the original source tree; the remaining 11 were
downloaded from the previously used numeric SVG endpoint. No mob graphics are
requested from the game at runtime.

## Performance and zoom controls

The existing status bar includes a logarithmic zoom slider and percentage beside
its +/- buttons. Wheel, pinch, keyboard +/- and the slider share the same camera
limits. Map revisits reuse bounded, version-aware map/artwork caches; uncached
maps show local progress while the current view remains available.

Run `npm run profile:maps` for reproducible draw-submission counts. See
[the performance audit](docs/performance-audit.md) for cache limits, development
console counters and manual browser profiling instructions. Submission counts
are not measured browser FPS. Snapshot registration and private extraction
utility requirements remain unchanged.
