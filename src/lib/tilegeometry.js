// Tile-layer images are normalized into map cells, as in the original viewer.
// SVG dimensions and raster resolution are sampling details, not world geometry.
export function tileQuad(x, y, tileWidth, tileHeight) {
  return [x * tileWidth, y * tileHeight, tileWidth, tileHeight];
}
export const tileDefinition = (map, gid) => map.resolvedTiles?.[(gid >>> 0) & 0x0fffffff];

// Screen/image coordinates have their origin at the top left. Tiled applies
// diagonal x/y swap first when drawing; sampling applies its inverse last.
// Swapping bottom-left and top-right is a main-diagonal reflection in these
// top-left image coordinates (not [1-y, 1-x]).
export const flipUvGlsl = `
  if (hori) position.x = 1.0 - position.x;
  if (vert) position.y = 1.0 - position.y;
  if (diag) position = position.yx;
`;
export function tileUv(x, y, horizontal, vertical, diagonal) {
  if (horizontal) x = 1 - x;
  if (vertical) y = 1 - y;
  return diagonal ? [y, x] : [x, y];
}

export function tileFlags(raw) {
  const gid = raw >>> 0;
  return { horizontal: !!(gid & 0x80000000), vertical: !!(gid & 0x40000000), diagonal: !!(gid & 0x20000000) };
}

// Map geometry uses game pixels * .75; artwork resolution is independent.
// Objects use their explicit rectangular size and rotate about their anchor.
export function objectQuad(object, definition = {}, layer = {}) {
  const scale = .75;
  const w = (object.width || definition.imagewidth || 0) * scale;
  const h = (object.height || definition.imageheight || 0) * scale;
  const alignment = definition.objectalignment || 'bottomleft';
  const anchors = {
    topleft: [0, 0], top: [.5, 0], topright: [1, 0],
    left: [0, .5], center: [.5, .5], right: [1, .5],
    bottomleft: [0, 1], bottom: [.5, 1], bottomright: [1, 1]
  };
  const [ax, ay] = anchors[alignment] || anchors.bottomleft;
  const rotation = (object.rotation || 0) * Math.PI / 180;
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const diagonal = !!((object.gid >>> 0) & 0x20000000);
  // Tiled CellRenderer scales tile offsets with the image, then compensates
  // for the exchanged image axes about the bottom-left of the source bounds.
  const dx = -ax * w + (definition.tileoffset?.x || 0) * w / (definition.imagewidth || w / scale || 1);
  const dy = -ay * h + (definition.tileoffset?.y || 0) * h / (definition.imageheight || h / scale || 1) + (diagonal ? h - w : 0);
  return { quad: [
    (object.x + (layer.offsetx || 0) + (layer.x || 0)) * scale + c * dx - s * dy,
    (object.y + (layer.offsety || 0) + (layer.y || 0)) * scale + s * dx + c * dy,
    diagonal ? h : w, diagonal ? w : h
  ], rotation };
}

// Preserve the map's painter order, including tile objects between terrain layers.
// This list is built once per map, never batched/reordered by texture identity.
export function mapDrawCommands(layers, tileWidth, tileHeight, definitions = {}, renderorder = 'right-down') {
  const commands = [];
  for (const layer of layers) {
    if (layer.visible === false || layer.opacity === 0) continue;
    const opacity = layer.opacity ?? 1;
    if (layer.data) {
      const width = layer.width, height = layer.height;
      const xs = Array.from({ length: width }, (_, i) => renderorder.startsWith('left') ? width - 1 - i : i);
      const ys = Array.from({ length: height }, (_, i) => renderorder.endsWith('up') ? height - 1 - i : i);
      for (const y of ys) for (const x of xs) {
        const raw = layer.data[x + y * width] >>> 0;
        if (!(raw & 0x0fffffff)) continue;
        const definition = definitions[raw & 0x0fffffff];
        const quad = tileQuad(x + (layer.x || 0), y + (layer.y || 0), tileWidth, tileHeight);
        quad[0] += (layer.offsetx || 0) * .75 + (definition?.tileoffset?.x || 0) * tileWidth / (definition?.imagewidth || tileWidth / .75);
        quad[1] += (layer.offsety || 0) * .75 + (definition?.tileoffset?.y || 0) * tileHeight / (definition?.imageheight || tileHeight / .75);
        if (raw & 0x20000000) {
          quad[1] += tileHeight - tileWidth;
          [quad[2], quad[3]] = [tileHeight, tileWidth];
        }
        commands.push({ raw, quad, rotation: 0, opacity, layer: layer.name, x, y, object: false });
      }
    }
    let objects = (layer.objects || []).filter(o => o.gid && o.visible !== false);
    if (layer.draworder !== 'index') objects = [...objects].sort((a, b) => a.y - b.y);
    for (const o of objects) commands.push({
      raw: o.gid >>> 0, ...objectQuad(o, definitions[(o.gid >>> 0) & 0x0fffffff], layer),
      opacity, layer: layer.name, objectId: o.id, object: true
    });
  }
  return commands;
}
