# Manual map copies

The viewer tries Florr's official map URL first. If that request fails, it tries
the corresponding file in this directory. Manual maps are optional; add only the
maps currently available.

## File naming

Use the same map ID and relative path as the official URL, with `.tmj` added:

- Official `.../maps/garden.tmj` → `public/manual_maps/garden.tmj`
- Official `.../maps/br/garden.tmj` → `public/manual_maps/br/garden.tmj`
- Official `.../maps/shipwreck.tmj` → `public/manual_maps/shipwreck.tmj`

Add each file's ID to `manifest.json`. Set `updatedAt` to the date/time the TMJ
was last updated, in ISO 8601 format. This is the displayed content-update date;
if omitted, the browser falls back to the static host's Last-Modified header or
the time it fetched the file. The warning icon indicates that the map currently
being shown came from this manual copy.

Example manifest entry: `{ "id": "br/garden", "updatedAt": "2026-12-26T12:00:00Z" }`.
Do not add IDs whose files are not present. After adding or replacing a map,
update `updatedAt` so browsers request the new copy instead of a cached one.