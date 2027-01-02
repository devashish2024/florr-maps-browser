import JSZip from 'jszip';
import { BudgetCache } from './cache.js';
import { ungzip } from 'pako';
export const FLAGS = 0xe0000000;
export const gidValue = value => value >>> 0 & 0x0fffffff;
export function resolvePath(owner, reference) {
  if (typeof reference !== 'string' || !reference || /[\\?#]/.test(reference) || reference.includes('\0') || /^(?:\/|[a-z]+:)/i.test(reference)) throw new Error(`Invalid asset reference: ${reference}`);
  const parts = owner.split('/').slice(0, -1);
  for (const part of reference.split('/')) {
    if (part === '..') {
      if (!parts.length) throw new Error('Asset path escapes archive');
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}
function relativePath(owner, target) {
  const from = owner.split('/').slice(0, -1);
  const to = target.split('/');
  while (from.length && to.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => '..'), ...to].join('/');
}
function resolveAssetPath(provider, owner, reference) {
  const relative = resolvePath(owner, reference);
  if (provider.has(relative)) return relative;
  const archiveRoot = resolvePath('file', reference);
  return provider.has(archiveRoot) ? archiveRoot : relative;
}
export function validateManifest(value) {
  if (value?.schemaVersion !== 1 || !Array.isArray(value.versions) || !value.versions.length) throw new Error('Invalid version manifest');
  const ids = new Set();
  for (const version of value.versions) {
    if (!/^[\w][\w.-]*$/.test(version.id || '') || ids.has(version.id)) throw new Error('Invalid or duplicate version ID');
    if (version.date && (!/^\d{4}-\d{2}-\d{2}$/.test(version.date) || !Number.isFinite(Date.parse(version.date)))) throw new Error('Invalid extraction date');
    if (!Number.isInteger(version.typeVersion) || version.typeVersion < 1) throw new Error('Invalid map viewer type version');
    ids.add(version.id);
  }
  if (!ids.has(value.latest)) throw new Error('Latest version is not registered');
  return value;
}
export function mapExtension(typeVersion) {
  if (typeVersion === 1) return '.tmj';
  if (typeVersion === 2) return '.bin';
  throw new Error(`Unsupported map viewer type version: ${typeVersion}`);
}
export function findMapPath(provider, id, typeVersion, collection = 'maps') {
  const path = `${collection}/${id}${mapExtension(typeVersion)}`;
  return provider?.has(path) ? path : null;
}
// Inspect original central-directory names before JSZip can sanitize/overwrite them.
export function inspectZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length > 64 * 1024 * 1024) throw new Error('ZIP exceeds 64 MiB');
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) if (v.getUint32(end, true) === 0x06054b50) break;
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error('Invalid ZIP directory');
  if (v.getUint16(end + 4, true) || v.getUint16(end + 6, true)) throw new Error('Multi-volume ZIP unsupported');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true),
    expanded = 0;
  const names = new Set();
  if (count > 5000 || count === 65535) throw new Error('Too many ZIP entries / ZIP64 unsupported');
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || v.getUint32(at, true) !== 0x02014b50) throw new Error('Invalid ZIP entry');
    const flags = v.getUint16(at + 8, true),
      method = v.getUint16(at + 10, true),
      size = v.getUint32(at + 24, true);
    const len = v.getUint16(at + 28, true),
      extra = v.getUint16(at + 30, true),
      comment = v.getUint16(at + 32, true);
    const name = new TextDecoder('utf-8', {
      fatal: true
    }).decode(bytes.subarray(at + 46, at + 46 + len));
    if (!name || name.startsWith('/') || /[\\:]/.test(name) || name.includes('\0') || name.split('/').some(p => p === '..' || p === '.') || names.has(name)) throw new Error(`Unsafe or duplicate ZIP path: ${name}`);
    names.add(name);
    expanded += size;
    if (flags & 1 || ![0, 8].includes(method) || size > 32 * 1024 * 1024 || expanded > 128 * 1024 * 1024) throw new Error('Unsupported ZIP or expanded size limit exceeded');
    at += 46 + len + extra + comment;
  }
  return names;
}
export async function zipProvider(bytes, id, integrity = false) {
  inspectZip(bytes);
  const zip = await JSZip.loadAsync(bytes, {
    checkCRC32: integrity
  });
  const paths = Object.keys(zip.files).filter(p => !zip.files[p].dir);
  const reads = new BudgetCache({maxEntries:1024,maxBytes:8*1024*1024,retainOversized:false});
  const json = new BudgetCache({maxEntries:64,maxBytes:2*1024*1024,retainOversized:false});
  const pathSet = new Set(paths);
  return {
    id,
    paths,
    has: p => pathSet.has(p),
    text(p) {
      if (!zip.file(p)) throw new Error(`Missing asset: ${p}`);
      const cached = reads.get(p);
      if (cached !== undefined) return Promise.resolve(cached);
      return zip.file(p).async('string').then(text => reads.set(p,text,text.length*2));
    },
    bytes(p) {
      if (!zip.file(p)) throw new Error(`Missing asset: ${p}`);
      return zip.file(p).async('uint8array');
    },
    async json(p) {
      const cached = json.get(p);
      if (cached) return cached;
      const text = await this.text(p);
      return json.set(p,JSON.parse(text),text.length*2);
    },
    cacheStats: () => ({text:reads.snapshot(),tilesets:json.snapshot()}),
    async blob(p) {
      if (!zip.file(p)) throw new Error(`Missing asset: ${p}`);
      return zip.file(p).async('blob');
    },
    dispose() {
      reads.clear();
      json.clear();
    }
  };
}
export function staticProvider(base, paths) {
  const reads = new BudgetCache({maxEntries:1024,maxBytes:8*1024*1024,retainOversized:false});
  const json = new BudgetCache({maxEntries:64,maxBytes:2*1024*1024,retainOversized:false});
  const pathSet = new Set(paths);
  return {
    id: 'legacy',
    paths,
    has: p => pathSet.has(p),
    async text(p) {
      if (!pathSet.has(p)) throw new Error('Unknown legacy file');
      const cached = reads.get(p);
      if (cached !== undefined) return cached;
      const r = await fetch(p.startsWith("archived_maps/") ? base + p : base + "legacy/" + p);
      if (!r.ok) throw new Error(`Missing legacy file: ${p}`);
      const text = await r.text();
      return reads.set(p,text,text.length*2);
    },
    async blob(p) {
      return new Blob([await this.text(p)]);
    },
    async json(p) {
      const cached = json.get(p);
      if (cached) return cached;
      const text = await this.text(p);
      return json.set(p,JSON.parse(text),text.length*2);
    },
    dispose() { reads.clear();json.clear(); }
  };
}
const propertyValue = value => {
  if (value === 'true' || value === 'false') return {type: 'bool', value: value === 'true'};
  if (/^[+-]?\d+$/.test(value) && Number.isFinite(Number(value))) return {type: 'int', value: Number(value)};
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))) return {type: 'float', value: Number(value)};
  return {type: 'string', value};
};
async function decodeMapBinary(provider, path) {
  const bytes = await provider.bytes(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const reader = start => ({
    pos: start,
    u32() {
      if (this.pos + 4 > bytes.length) throw new Error('Unexpected end of map binary');
      const value = view.getUint32(this.pos, true);
      this.pos += 4;
      return value;
    },
    f32() {
      if (this.pos + 4 > bytes.length) throw new Error('Unexpected end of map binary');
      const value = view.getFloat32(this.pos, true);
      this.pos += 4;
      if (!Number.isFinite(value)) throw new Error('Invalid map coordinate');
      return value;
    },
    string() {
      const start = this.pos;
      while (this.pos < bytes.length && bytes[this.pos] !== 0 && this.pos - start <= 65536) this.pos++;
      if (this.pos >= bytes.length || this.pos - start > 65536) throw new Error('Invalid map string');
      const value = decoder.decode(bytes.subarray(start, this.pos));
      this.pos++;
      return value;
    }
  });
  const properties = (r, count) => {
    if (count > 1000) throw new Error('Too many map properties');
    return Array.from({length: count}, () => {
      const name = r.string();
      const parsed = propertyValue(r.string());
      return {name, ...parsed};
    });
  };
  const header = reader(0);
  const width = header.u32(), height = header.u32(), tilewidth = header.u32(), tileheight = header.u32();
  const mapProperties = properties(header, header.u32());
  const tilesetCount = header.u32();
  if (!width || !height || width * height > 4000000 || !tilewidth || !tileheight || tilesetCount > 1000) throw new Error(`Unsupported map binary: ${path}`);
  const tilesets = Array.from({length: tilesetCount}, () => ({firstgid: header.u32(), source: header.string()}));
  const layerCount = header.u32();
  if (!layerCount || layerCount > 2000) throw new Error(`Invalid map layer count: ${path}`);
  const validGids = new Set();
  const resolvedTilesets = [];
  for (const entry of tilesets) {
    if (!Number.isInteger(entry.firstgid) || entry.firstgid < 1) throw new Error(`Invalid tileset firstgid in ${path}`);
    const candidates = [resolvePath(path, entry.source), resolvePath('map.bin', entry.source)];
    const owner = candidates.find(candidate => provider.has(candidate));
    if (!owner) throw new Error(`Missing tileset: ${entry.source} referenced by ${path}`);
    const tileset = provider.json ? await provider.json(owner) : JSON.parse(await provider.text(owner));
    if (!Array.isArray(tileset.tiles)) throw new Error(`Invalid image collection: ${owner}`);
    for (const tile of tileset.tiles) if (Number.isInteger(tile.id) && tile.id >= 0) validGids.add(entry.firstgid + tile.id);
    resolvedTilesets.push({...entry, source: relativePath(path, owner)});
  }
  const validGid = gid => !gid || validGids.has(gidValue(gid));
  const candidates = [];
  for (let offset = header.pos; offset + 4 <= bytes.length; offset++) {
    const type = view.getUint32(offset, true);
    if (type === 1 || type === 0) {
      try {
        const r = reader(offset);
        r.u32();
        const visible = type === 0 ? r.u32() : 1;
        const layerWidth = r.u32(), layerHeight = r.u32();
        if (visible > 1 || !layerWidth || !layerHeight || layerWidth * layerHeight > 4000000) continue;
        const layerProperties = properties(r, r.u32());
        const paletteCount = r.u32();
        if (!paletteCount || paletteCount > 256 || r.pos + paletteCount * 4 + layerWidth * layerHeight > bytes.length) continue;
        const palette = Array.from({length: paletteCount}, () => r.u32());
        const data = new Array(layerWidth * layerHeight);
        let nonempty = 0, invalid = false;
        for (let i = 0; i < data.length; i++) {
          const index = bytes[r.pos + i];
          const gid = palette[index];
          if (gid === undefined || !validGid(gid)) {
            invalid = true;
            break;
          }
          data[i] = gid;
          if (gid) nonempty++;
        }
        if (invalid) continue;
        r.pos += data.length;
        candidates.push({
          start: offset,
          end: r.pos,
          score: 100000 + r.pos - offset + nonempty * 10,
          layer: {
            name: `Layer ${candidates.length + 1}`,
            type: 'tilelayer',
            width: layerWidth,
            height: layerHeight,
            visible: visible !== 0,
            opacity: 1,
            properties: layerProperties,
            data
          }
        });
      } catch {
        continue;
      }
    } else if (type === 2) {
      try {
        const r = reader(offset);
        r.u32();
        const mode = r.u32(), count = r.u32();
        if (mode > 1 || !count || count > 10000 || r.pos + count * 24 > bytes.length) continue;
        const gidOffset = r.pos;
        const gids = Array.from({length: count}, (_, i) => view.getUint32(gidOffset + i * 4, true));
        if (!gids.every(validGid)) continue;
        const columnsOffset = gidOffset + count * 4;
        const columns = Array.from({length: 5}, (_, column) => Array.from({length: count}, (_, i) => view.getFloat32(columnsOffset + (column * count + i) * 4, true)));
        if (columns.some((column, i) => column.some(value => !Number.isFinite(value) || Math.abs(value) > 10000000 || (i === 2 || i === 3) && value < 0 || i === 4 && Math.abs(value) > 10000))) continue;
        r.pos = columnsOffset + count * 20;
        const objects = gids.map((gid, i) => ({
          id: i + 1,
          gid,
          x: columns[0][i],
          y: columns[1][i],
          width: columns[2][i],
          height: columns[3][i],
          rotation: columns[4][i],
          name: '',
          type: '',
          visible: true
        }));
        if (gids.some(gid => !gid)) {
          for (const object of objects) {
            object.type = r.string();
            object.name = r.string();
            object.properties = properties(r, r.u32());
            const shape = r.u32();
            if (shape === 1) object.ellipse = true;
            else if (shape === 2 || shape === 3) {
              const pointCount = r.u32();
              if (pointCount > 10000) throw new Error('Too many object points');
              object[shape === 2 ? 'polygon' : 'polyline'] = Array.from({length: pointCount}, () => ({x: r.f32(), y: r.f32()}));
            } else if (shape === 4) object.point = true;
            else if (shape !== 0) throw new Error('Unsupported map object shape');
          }
        }
        candidates.push({
          start: offset,
          end: r.pos,
          score: 100000 + r.pos - offset + gids.filter(Boolean).length * 100,
          layer: {
            name: `Layer ${candidates.length + 1}`,
            type: 'objectgroup',
            draworder: 'index',
            visible: true,
            opacity: 1,
            objects
          }
        });
      } catch {
        continue;
      }
    }
  }
  const sorted = candidates.sort((a, b) => a.end - b.end || a.start - b.start);
  const best = new Array(sorted.length + 1).fill(0);
  const selected = new Array(sorted.length + 1).fill(false);
  const previous = new Array(sorted.length);
  for (let i = 0; i < sorted.length; i++) {
    let low = 0, high = i;
    while (low < high) {
      const middle = low + high >> 1;
      if (sorted[middle].end <= sorted[i].start) low = middle + 1;
      else high = middle;
    }
    previous[i] = low;
    const include = best[low] + sorted[i].score;
    if (include > best[i]) {
      best[i + 1] = include;
      selected[i + 1] = true;
    } else {
      best[i + 1] = best[i];
    }
  }
  const layers = [];
  for (let i = sorted.length; i > 0;) {
    if (selected[i]) {
      layers.push(sorted[i - 1].layer);
      i = previous[i - 1];
    } else i--;
  }
  layers.reverse();
  if (!layers.some(layer => layer.type === 'tilelayer')) throw new Error(`No renderable tile layers in ${path}`);
  layers.forEach((layer, index) => {
    layer.name = `Layer ${index + 1}`;
  });
  return {width, height, tilewidth, tileheight, properties: mapProperties, tilesets: resolvedTilesets, layers, orientation: 'orthogonal'};
}
export async function prepareMap(provider, path) {
  const data = path.endsWith('.bin') ? await decodeMapBinary(provider, path) : JSON.parse(await provider.text(path));
  if (!Array.isArray(data.layers) || data.layers.length > 2000) throw new Error('Invalid map layers');
  if (data.orientation !== 'orthogonal' || data.infinite || !Number.isInteger(data.width) || !Number.isInteger(data.height) || data.width * data.height > 4000000 || !(data.tilewidth > 0 && data.tileheight > 0)) throw new Error(`Unsupported map: ${path}`);
  const definitions = new Map(),
    images = new Map();
  const firstgids = new Set();
  for (const entry of data.tilesets || []) {
    if (!Number.isInteger(entry.firstgid) || entry.firstgid < 1 || firstgids.has(entry.firstgid)) throw new Error(`Invalid tileset firstgid in ${path}`);
    firstgids.add(entry.firstgid);
    const owner = entry.source ? resolvePath(path, entry.source) : path;
    const ts = entry.source ? (provider.json ? await provider.json(owner) : JSON.parse(await provider.text(owner))) : entry;
    if (ts.image) throw new Error(`Atlas tileset unsupported: ${owner}`);
    entry.tiles = (ts.tiles || []).map(tile => ({
      ...tile,
      name: tile.name || tile.type || tile.image
    }));
    entry.tilecount = ts.tilecount;
    for (const tile of entry.tiles) {
      if (!Number.isInteger(tile.id) || tile.id < 0) throw new Error(`Invalid local tile ID in ${owner}`);
      if (!tile.image) continue;
      const image = resolveAssetPath(provider, owner, tile.image);
      if (!provider.has(image)) throw new Error(`Missing image: ${path} → ${owner} → ${image}`);
      const gid = entry.firstgid + tile.id;
      if (definitions.has(gid)) throw new Error(`Overlapping tile GID ${gid}`);
      definitions.set(gid, {
        ...tile,
        image,
        owner,
        firstgid: entry.firstgid,
        localId: tile.id,
        tileoffset: ts.tileoffset,
        objectalignment: ts.objectalignment
      });
    }
  }
  const used = new Set();
  for (const layer of data.layers || []) {
    if (layer.type === 'group' || layer.chunks) throw new Error(`Unsupported layer in ${path}`);
    if (layer.type === 'imagelayer' && layer.image) throw new Error(`Image layer unsupported: ${path}`);
    if (layer.type === 'tilelayer') {
      layer.width ??= data.width;
      layer.height ??= data.height;
      if (layer.encoding === 'base64' && layer.compression === 'gzip' && typeof layer.data === 'string') {
        const bytes = ungzip(Uint8Array.from(atob(layer.data), c => c.charCodeAt(0)));
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        layer.data = Array.from({
          length: bytes.length / 4
        }, (_, i) => view.getUint32(i * 4, true));
        delete layer.encoding;
        delete layer.compression;
      }
      if (!Array.isArray(layer.data) || layer.data.length !== (layer.width ?? data.width) * (layer.height ?? data.height)) throw new Error(`Invalid numeric tile layer: ${path}`);
      for (const gid of layer.data) {
        if (!Number.isInteger(gid) || gid < 0 || gid > 0xffffffff) throw new Error('Invalid GID');
        if (gidValue(gid)) used.add(gidValue(gid));
      }
    }
    for (const o of layer.objects || []) if (o.gid) used.add(gidValue(o.gid));
  }
  for (const gid of used) {
    const entry = [...data.tilesets].sort((a, b) => b.firstgid - a.firstgid).find(e => e.firstgid <= gid);
    const def = definitions.get(gid);
    if (def && def.firstgid !== entry?.firstgid) throw new Error(`Tile outside owning tileset range: ${gid} in ${path}`);
    if (!def) throw new Error(`Unknown GID ${gid} in ${path}`);
    images.set(def.image, def);
  }
  data.resolvedTiles = Object.fromEntries(definitions);
  return {
    data,
    definitions,
    images,
    used
  };
}
