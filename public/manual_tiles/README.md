# Optional manual tile assets

If the official tileset or individual tile SVGs are unavailable, the viewer
also checks this folder. To provide a complete local tileset, place
`tileset.tsj` here and mirror its image paths under this directory (for example,
`tiles/ground.svg` is served from `public/manual_tiles/tiles/ground.svg`). Missing
manual tile files are skipped so map loading can continue with the available
sprites.