import { fetchTextWithMeta, fetchWithTimeout } from "./proxy.js";
import { loadManualMapManifest, toMapName } from "./maplist.js";

const MAPS_BASE_URL = "https://florr.io/static/maps";
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// In-memory cache: mapId -> raw TMJ string
const mapCache = new Map();
// In-memory cache: mapId -> last-fetched timestamp string
const mapLastFetched = new Map();
const mapSources = new Map();
const mapUpdatedAt = new Map();

const loadOfficialOrManualMap = async (id, skipCache) => {
  try {
    const { text, lastFetched } = await fetchTextWithMeta(`${MAPS_BASE_URL}/${id}.tmj`, skipCache, {
      ttlMs: ONE_WEEK_MS,
      cacheKey: `map:${id}`,
    });
    return { text, source: "official", lastFetched, updatedAt: lastFetched || new Date().toISOString() };
  } catch (officialError) {
    const manualMap = (await loadManualMapManifest()).find((map) => map.id === id);
    if (!manualMap) throw officialError;

    const url = `${manualMap.manualPath}?updated=${encodeURIComponent(manualMap.manualUpdatedAt || Date.now())}`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) {
      throw new Error(`Official map failed (${officialError.message}); manual map ${manualMap.manualPath} returned ${response.status}`);
    }
    return {
      text: await response.text(),
      source: "manual",
      lastFetched: response.headers.get("last-modified") || new Date().toISOString(),
      updatedAt: manualMap.manualUpdatedAt || response.headers.get("last-modified") || new Date().toISOString(),
    };
  }
};

const saveLoadedMap = (id, result) => {
  mapCache.set(id, result.text);
  mapLastFetched.set(id, result.lastFetched || new Date().toISOString());
  mapSources.set(id, result.source);
  mapUpdatedAt.set(id, result.updatedAt || result.lastFetched || new Date().toISOString());
};

export const ensureMapLoaded = async (id, onStatus) => {
  if (mapCache.has(id)) return true;

  onStatus?.(`Loading map ${toMapName(id)}...`);

  try {
    const result = await loadOfficialOrManualMap(id, false);
    saveLoadedMap(id, result);
    return true;
  } catch (err) {
    console.warn(`Failed to load map ${id}:`, err);
    return false;
  }
};

export const refreshMap = async (id) => {
  mapCache.delete(id);
  mapLastFetched.delete(id);
  mapSources.delete(id);
  mapUpdatedAt.delete(id);

  try {
    const result = await loadOfficialOrManualMap(id, true);
    saveLoadedMap(id, result);
    return true;
  } catch {
    return false;
  }
};

export const ensureArchivedMapLoaded = async (id, onStatus) => {
  const cacheKey = `archived/${id}`;
  if (mapCache.has(cacheKey)) return true;

  onStatus?.(`Loading archived map ${id}...`);

  try {
    const response = await fetchWithTimeout(`/archived_maps/${id}.tmj`);
    if (!response.ok) {
      console.error(`Failed to load archived map ${id}: ${response.status}`);
      return false;
    }
    const raw = await response.text();
    mapCache.set(cacheKey, raw);
    mapLastFetched.set(cacheKey, new Date().toISOString());
    return true;
  } catch (err) {
    console.error(`Failed to load archived map ${id}:`, err);
    return false;
  }
};

export const getMapRaw = (id) => mapCache.get(id);
export const getMapLastFetched = (id) => mapLastFetched.get(id) || null;
export const getMapSource = (id) => mapSources.get(id) || null;
export const getMapUpdatedAt = (id) => mapUpdatedAt.get(id) || null;
export const getAllMapLastFetched = () => Object.fromEntries(mapLastFetched);
export const isMapLoaded = (id) => mapCache.has(id);

// Find a warp or warp_destination by name in a map
export const findWarpPointInMap = (mapId, warpPointName) => {
  const rawText = mapCache.get(mapId);
  if (!rawText) return null;

  try {
    const data = JSON.parse(rawText);
    let fallback = null;
    for (const layer of data.layers) {
      if (!layer.objects) continue;
      for (const obj of layer.objects) {
        if (obj.name !== warpPointName) continue;
        const cx = (obj.x + (obj.width ?? 0) / 2) * 0.75;
        const cy = (obj.y + (obj.height ?? 0) / 2) * 0.75;
        if (obj.type === "warp_destination") {
          const result = { x: cx, y: cy };
          console.log(`Found warp_destination "${warpPointName}" in ${mapId}:`, result);
          return result;
        }
        if (obj.type === "warp" && !fallback) {
          fallback = { x: cx, y: cy };
        }
      }
    }
    if (fallback) {
      console.log(`Found warp (fallback) "${warpPointName}" in ${mapId}:`, fallback);
      return fallback;
    }
    console.log(`Warp "${warpPointName}" NOT found in ${mapId}`);
    return null;
  } catch (err) {
    console.error(`Error parsing map ${mapId}:`, err);
    return null;
  }
};
