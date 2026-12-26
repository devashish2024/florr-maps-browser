const maps = new Map();
export const setMapRaw = (id, data) => maps.set(id, JSON.stringify(data));
export const clearMaps = () => maps.clear();
export const getMapRaw = id => maps.get(id);
export const isMapLoaded = id => maps.has(id);
export function findWarpPointInMap(id, name) {
  const raw = maps.get(id);
  if (!raw) return null;
  const objects = JSON.parse(raw).layers.flatMap(l => l.objects || []);
  const o = objects.find(o => o.name === name && o.type === 'warp_destination') || objects.find(o => o.name === name && o.type === 'warp');
  return o ? {
    x: (o.x + (o.width || 0) / 2) * .75,
    y: (o.y + (o.height || 0) / 2) * .75
  } : null;
}
export const getMapSource = () => 'archive';
export const getMapUpdatedAt = () => null;
export const getMapLastFetched = () => null;
