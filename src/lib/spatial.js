export const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const contains = (a, x, y) => x >= a[0] && x <= a[2] && y >= a[1] && y <= a[3];
export function quadBounds([x, y, w, h], rotation = 0) {
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const xs = [x, x + c * w, x - s * h, x + c * w - s * h];
  const ys = [y, y + s * w, y + c * h, y + s * w + c * h];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
export const unionBounds = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

// Oversized regions go into a short overflow list rather than thousands of cells.
// Queries restore input order, so spatial lookup cannot alter painter ordering.
export class SpatialIndex {
  constructor(items, bounds = item => item.bounds, cellSize = 4096) {
    this.items = items;
    this.bounds = items.map(bounds);
    this.cellSize = cellSize;
    this.cells = new Map();
    this.overflow = [];
    this.bounds.forEach((b, i) => {
      const [x0,y0,x1,y1] = this.cellRange(b);
      if ((x1-x0+1)*(y1-y0+1) > 256) { this.overflow.push(i); return; }
      for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) {
        const key = `${x},${y}`;
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(i);
      }
    });
  }
  cellRange(b) { return b.map(n => Math.floor(n / this.cellSize)); }
  query(bounds) {
    const [x0,y0,x1,y1] = this.cellRange(bounds);
    // Full-map queries are cheaper than enumerating a large empty grid.
    if ((x1-x0+1)*(y1-y0+1) > Math.max(256, this.cells.size * 2)) {
      return this.items.filter((_,i) => intersects(this.bounds[i], bounds));
    }
    const ids = new Set(this.overflow);
    for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) {
      for(const id of this.cells.get(`${x},${y}`) || []) ids.add(id);
    }
    return [...ids].sort((a,b)=>a-b).filter(i=>intersects(this.bounds[i],bounds)).map(i=>this.items[i]);
  }
}

export const OVERLAY_KINDS = ['mobSpawners','spawnDrops','checkPoints','warps','shortcuts','unknownObjects'];
export function overlayBounds(object, kind) {
  // Include line widths, point markers and special dev-flower artwork.
  const padding = kind === 'warps' ? 120 : 160;
  const points = object.rawObj?.polygon;
  const xs = points?.map(p=>p.x) || [0,object.width || 0];
  const ys = points?.map(p=>p.y) || [0,object.height || 0];
  return [object.x + Math.min(...xs) - padding, object.y + Math.min(...ys) - padding,
    object.x + Math.max(...xs) + padding, object.y + Math.max(...ys) + padding];
}
export function overlayIndex(map) {
  const entries = OVERLAY_KINDS.flatMap(kind => (map[kind] || []).map(object => ({ kind, object, bounds: overlayBounds(object,kind) })));
  const byObject = new Map(entries.map(e=>[e.object,e.bounds]));
  const index = new SpatialIndex(entries);
  return {
    byObject,
    query(bounds) {
      const result = Object.fromEntries(OVERLAY_KINDS.map(kind=>[kind,[]]));
      for(const entry of index.query(bounds)) result[entry.kind].push(entry.object);
      return result;
    }
  };
}
