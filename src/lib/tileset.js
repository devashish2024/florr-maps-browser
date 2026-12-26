import { fetchText, fetchTextWithMeta } from "./proxy.js";

const TILESET_URL = "https://florr.io/static/tiles/tileset.tsj";
const TILES_BASE_URL = "https://florr.io/static/tiles";
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

let tilesetLastFetched = null;

export const getTilesetLastFetched = () => tilesetLastFetched;

export const loadTiles = async (onStatus, skipCache) => {
  onStatus?.("Loading tileset...");

  let raw;
  let lastFetched;
  try {
    ({ text: raw, lastFetched } = await fetchTextWithMeta(TILESET_URL, skipCache, {
      ttlMs: ONE_YEAR_MS,
      cacheKey: "tileset.tsj",
    }));
  } catch (officialError) {
    try {
      raw = await fetchText("/manual_tiles/tileset.tsj", true);
      lastFetched = new Date().toISOString();
      console.warn("Using the local manual tileset because the official tileset failed:", officialError);
    } catch (manualError) {
      console.warn("No usable official or manual tileset; continuing without tile sprites:", manualError);
      tilesetLastFetched = null;
      return { tiles: new Map(), tileFileEntries: [], rawTileset: "{}" };
    }
  }
  tilesetLastFetched = lastFetched;
  const tileset = JSON.parse(raw);

  const idToImage = new Map();
  for (const tile of tileset.tiles ?? []) {
    if (!tile.image || !tile.image.endsWith(".svg")) continue;
    idToImage.set(tile.id, tile.image);
  }

  const uniqueImages = [...new Set(idToImage.values())];
  const fetchedSvg = new Map();

  const results = await Promise.allSettled(
    uniqueImages.map(async (image, idx) => {
      const url = `${TILES_BASE_URL}/${image}`;
      let svg;
      try {
        svg = await fetchText(url, skipCache, {
          ttlMs: ONE_YEAR_MS,
          cacheKey: `tile:${image}`,
        });
      } catch (officialError) {
        try {
          svg = await fetchText(`/manual_tiles/${image}`, true);
          console.warn(`Using local manual tile ${image} after official fetch failed:`, officialError);
        } catch {
          throw officialError;
        }
      }
      return { image, svg, idx };
    })
  );

  results.forEach((result, idx) => {
    onStatus?.(`Loading tiles... ${idx + 1}/${uniqueImages.length}`);
    if (result.status !== "fulfilled") return;
    fetchedSvg.set(result.value.image, result.value.svg);
  });

  const tiles = new Map();
  const tileFileEntries = [];
  const seenImages = new Set();
  for (const [id, image] of idToImage) {
    const svg = fetchedSvg.get(image);
    if (svg) tiles.set(id, svg);
    if (!seenImages.has(image)) {
      seenImages.add(image);
      tileFileEntries.push({ id, name: image });
    }
  }

  return { tiles, tileFileEntries, rawTileset: raw };
};
