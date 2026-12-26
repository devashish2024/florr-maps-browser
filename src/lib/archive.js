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
export function validateManifest(value) {
  if (value?.schemaVersion !== 1 || !Array.isArray(value.versions) || !value.versions.length) throw new Error('Invalid version manifest');
  const ids = new Set();
  for (const version of value.versions) {
    if (!/^[\w][\w.-]*$/.test(version.id || '') || ids.has(version.id)) throw new Error('Invalid or duplicate version ID');
    if (version.date && (!/^\d{4}-\d{2}-\d{2}$/.test(version.date) || !Number.isFinite(Date.parse(version.date)))) throw new Error('Invalid extraction date');
    ids.add(version.id);
  }
  if (!ids.has(value.latest)) throw new Error('Latest version is not registered');
  return value;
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
export async function prepareMap(provider, path) {
  const data = JSON.parse(await provider.text(path));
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
      const image = resolvePath(owner, tile.image);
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
