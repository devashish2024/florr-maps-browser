# Help

Need help using FlorrMapBrowser? Here's a quick guide.

---

## Opening Maps

1. In the **Explorer** panel on the left, expand the **maps** folder. <br/>
2. Click any map name (e.g. Garden, Desert, Ocean) to open it. <br/>
3. The map renders in the main area — drag to pan, scroll to zoom. <br/>
4. **Middle-click** (mouse wheel click) to reset zoom to default.

## Viewing Tiles

1. Expand the **tiles** folder in the Explorer. <br/>
2. Click any tile SVG to see it rendered at full size.

## Viewing File Contents

- Click **tileset.tsj** to see the raw tileset definition. <br/>
- Click **maps.txt** to see the raw map list from florr.io.

## Map Interactions

- **Hover** over colored zones to see spawner info — difficulty, density, and which mobs spawn there. <br/>
- **Checkpoints** are shown as magenta outlines. Hover to see level requirements. <br/>
- **Mob sprites** appear in tooltips when hovering spawner zones.

## Sidebar

- The sidebar is **resizable** — drag the edge to adjust width. <br/>
- On mobile, tap the **☰** button to open the sidebar. <br/>
- Maps that failed to load appear at the bottom with a ⚠️ icon.

## Context Menu

- **Right-click** any file in the Explorer to open a context menu. <br/>
- **Copy URL** — copies the original florr.io URL for that file. <br/>
- **Open URL** — opens the original URL in a new browser tab. <br/>
- README.md and HELP.md are local files and don't have remote URLs.

## Keyboard & Mouse

| Action | Control |
| Pan | Click + drag |
| Zoom in/out | Scroll wheel |
| Reset zoom | Middle-click |
| Pinch zoom | Two-finger pinch (touch) |

---

## Need more help?

Join our Discord community for support, suggestions, and updates:

**[Join Discord](https://mobs.ashish.top/discord)**

## Map versions
Select an extraction date in the sidebar. Maps and assets belong to that version. Copy share link preserves the version and map. Select Legacy maps for the separate historical collection. Asset previews and original-file downloads are local. Biome species lists use current reference metadata.

## Adding a new map version

Snapshots are generated with a privately maintained extraction utility whose source is not included here. Place its ZIP in `public/manual/` unchanged, register the filename stem in `versions.json`, and change `latest` only when publishing a new default. Run `npm run validate:manual`, `npm test`, and `npm run build` before committing and publishing. See README for older versions, same-day updates, removal and cache troubleshooting.

## Local mob artwork and legacy context

Mob tooltip layout, rarity styling and spawn percentages use the original viewer.
All 79 mob IDs in the viewer catalog have locally bundled numeric SVGs. 68 came
from the adjacent original client source tree; the remaining 11 were downloaded
from the previously used florr.io numeric SVG endpoint. No game request occurs
at runtime. `public/mobs/manifest.json` records the local inventory.
Bundled named NPC/special graphics are retained. Current biome species lists are
reference metadata and do not establish historical spawn tables. Legacy artwork
fidelity information appears only when a legacy map is selected.

## Zoom slider and performance

Drag the bottom zoom slider for a detailed view or full-map overview. The
percentage and slider follow wheel, pinch, keyboard +/- and the existing zoom
buttons. Keyboard arrows adjust the slider while it has focus. Slider zoom
keeps the camera center subject to the existing map-edge limits.

Recent maps/artwork are cached within bounded limits. Switching back to a
retained map should preserve its camera and avoid repeating image decoding.
Uncached maps show a compact progress indicator without covering the current
map. Leaving the map view releases GPU resources; returning can still reuse
CPU-side map/artwork caches. Version IDs keep historical graphics isolated.

For development profiling, use `npm run profile:maps` for source-derived draw
counts. In the Vite development console inspect `__florrMapsPerf.frame`,
`__florrMapsPerf.renderer`, `__florrMapsPerf.assets()` and
`__florrMapsPerf.archives()`. `__florrMapsPerf.inspectVisible()` explicitly counts
commands whose bounds intersect the viewport and should not be polled during a benchmark.
These counters are not browser FPS measurements. On idle maps the frame counter
values stop changing because the animation loop sleeps.
