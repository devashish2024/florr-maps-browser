import JSZip from 'jszip';
import { useState, useEffect, useRef } from 'react';
import MapCanvas from './components/MapCanvas.jsx';
import SettingsViewer from './components/SettingsViewer.jsx';
import ReadmeViewer from './components/ReadmeViewer.jsx';
import { zipProvider, staticProvider, validateManifest, prepareMap } from './lib/archive.js';
import { setMapRaw, clearMaps, findWarpPointInMap } from './lib/maploader.js';
import { parseMap } from './lib/tiled.js';
import { svgToCanvasImage } from './lib/svgrender.js';
import './App.css';
const base = import.meta.env.BASE_URL;
const emptyMobSprites = new Map();
const legacy = ['a', 'battle_royale', 'pvp_1', 'pvp_2', 'pvp_3', 'sewers_old'];
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function App() {
  const [manifest, setManifest] = useState(null),
    [version, setVersion] = useState(''),
    [provider, setProvider] = useState(null),
    [selected, setSelected] = useState(''),
    [view, setView] = useState(null),
    [status, setStatus] = useState('Loading versions…'),
    [error, setError] = useState(''),
    [preview, setPreview] = useState(null),
    [menu, setMenu] = useState('map'),
    [cameraTarget, setCameraTarget] = useState(null);
  const generation = useRef(0),
    request = useRef(0),
    active = useRef(null),
    warpPoint = useRef(null);
  useEffect(() => {
    fetch(base + 'manual/versions.json', {
      cache: 'no-cache'
    }).then(r => {
      if (!r.ok) throw new Error('Version manifest unavailable');
      return r.json();
    }).then(validateManifest).then(m => {
      setManifest(m);
      setVersion(new URLSearchParams(location.search).get('version') || m.latest);
    }).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    const change = () => {
      const q = new URLSearchParams(location.search);
      setVersion(q.get('version') || manifest?.latest || '');
      setSelected(q.get('map') ? (q.get('version') === 'legacy' ? 'archived_maps/' : 'maps/') + q.get('map') + '.tmj' : '');
    };
    addEventListener('popstate', change);
    return () => removeEventListener('popstate', change);
  }, [manifest]);
  useEffect(() => {
    if (!manifest || !version) return;
    const token = ++generation.current;
    request.current++;
    const controller = new AbortController();
    setView(null);
    setProvider(null);
    setError('');
    setPreview(null);
    clearMaps();
    active.current?.dispose();
    active.current = null;
    async function load() {
      if (version === 'legacy') {
        const r = await fetch(base + 'legacy/assets.json');
        if (!r.ok) throw new Error('Legacy asset index unavailable');
        return staticProvider(base, [...legacy.map(n => 'archived_maps/' + n + '.tmj'), ...(await r.json())]);
      }
      if (!manifest.versions.some(v => v.id === version)) throw new Error('Requested version is not registered');
      setStatus('Downloading archive…');
      const response = await fetch(base + 'manual/' + version + '.zip', {
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Archive returned HTTP ${response.status}`);
      const reader = response.body?.getReader();
      let bytes;
      if (reader) {
        const chunks = [];
        let size = 0;
        for (;;) {
          const {
            done,
            value
          } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 64 * 1024 * 1024) throw new Error('Archive exceeds download limit');
          chunks.push(value);
          if (token === generation.current) setStatus(`Downloading archive: ${(size / 1048576).toFixed(1)} MiB`);
        }
        bytes = new Uint8Array(size);
        let at = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, at);
          at += chunk.length;
        }
      } else bytes = new Uint8Array(await response.arrayBuffer());
      if (token === generation.current) setStatus('Indexing archive…');
      return zipProvider(bytes, version);
    }
    load().then(p => {
      if (token !== generation.current) {
        p.dispose();
        return;
      }
      active.current = p;
      setProvider(p);
      const candidates = p.paths.filter(p => p.endsWith('.tmj'));
      const q = new URLSearchParams(location.search).get('map');
      setSelected(old => candidates.includes(old) ? old : candidates.find(p => p === `${version === 'legacy' ? 'archived_maps' : 'maps'}/${q}.tmj`) || candidates.find(p => p === 'maps/garden.tmj') || candidates[0] || '');
      setStatus('');
    }).catch(e => {
      if (token === generation.current && e.name !== 'AbortError') setError(e.message);
    });
    return () => {
      controller.abort();
      generation.current++;
    };
  }, [manifest, version]);
  useEffect(() => {
    if (!provider || !selected) return;
    const token = ++request.current;
    setView(null);
    setError('');
    setPreview(null);
    async function load() {
      setStatus(`Preparing ${selected}…`);
      const prepared = await prepareMap(provider, selected);
      const sprites = new Map();
      const canvases = new Map();
      let count = 0;
      for (const [path, def] of prepared.images) {
        if (token !== request.current) return;
        const svg = await provider.text(path);
        const rasterLimit = matchMedia("(max-width: 768px)").matches ? 128 : 256;
        const w = Math.min(def.imagewidth || 512, rasterLimit),
          h = Math.max(1, Math.round(w * (def.imageheight || 512) / (def.imagewidth || 512)));
        const canvas = await svgToCanvasImage(svg, w, h);
        if (!canvas) throw new Error(`SVG decode failed: ${path}`);
        canvas.renderWidth = (def.imagewidth || 512) * .75;
        canvas.renderHeight = (def.imageheight || 512) * .75;
        canvases.set(path, canvas);
        setStatus(`Decoding map artwork ${++count}/${prepared.images.size}`);
        await new Promise(r => setTimeout(r, 0));
      }
      for (const gid of prepared.used) sprites.set(gid, canvases.get(prepared.definitions.get(gid).image));
      const id = selected.replace(/^(maps|archived_maps)\//, '').slice(0, -4);
      setMapRaw(id, prepared.data);
      const parsed = parseMap(id);
      if (warpPoint.current) {
        setCameraTarget(findWarpPointInMap(id, warpPoint.current));
        warpPoint.current = null;
      }
      if (token !== request.current) return;
      const q = new URLSearchParams(location.search);
      q.set('version', version);
      q.set('map', id);
      history.replaceState(null, '', '?' + q);
      setView({
        data: parsed,
        sprites,
        key: version + ':' + id,
        id
      });
      setStatus('');
    }
    load().catch(e => {
      if (token === request.current) {
        setError(e.message);
        setStatus('');
      }
    });
    return () => {
      request.current++;
    };
  }, [provider, selected, version]);
  async function downloadGroup(prefix) {
    try {
      const zip = new JSZip();
      for (const path of provider.paths.filter(path => path.startsWith(prefix))) zip.file(path, await provider.blob(path));
      download(await zip.generateAsync({type: 'blob'}), prefix.replaceAll('/', '') + '.zip');
    } catch (error) { setError(error.message); }
  }
  async function inspect(path) {
    request.current++;
    const token = generation.current;
    setView(null);
    setSelected('');
    setStatus('');
    setError('');
    try {
      const text = await provider.text(path);
      if (token !== generation.current) return;
      setPreview({
        path,
        text
      });
      setMenu('preview');
    } catch (e) {
      setError(e.message);
    }
  }
  const maps = provider?.paths.filter(p => p.endsWith('.tmj')) || [];
  const files = provider?.paths.filter(p => /\.(tsj|svg)$/.test(p)) || [];
  return <div style={{
    display: 'flex',
    height: '100dvh',
    background: '#1a1a1a',
    color: '#ccc',
    fontFamily: 'Game, sans-serif'
  }}>
 <aside style={{
      width: 240,
      minWidth: 160,
      maxWidth: '40vw',
      overflow: 'auto',
      padding: 12,
      background: '#202020'
    }}>
 <strong>FlorrMapBrowser</strong><p><select aria-label="Map version" style={{
          width: '100%'
        }} value={version} onChange={e => {
          setMenu('map');
          setVersion(e.target.value);
        }}>{manifest?.versions.map(v => <option key={v.id} value={v.id}>{v.label || v.date || v.id.split('-').slice(0, 3).join('-')}</option>)}<option value="legacy">Legacy maps</option></select></p>
 <small title={version}>Extraction date: {manifest?.versions.find(v => v.id === version)?.date || 'unknown'}</small>
 <p><button onClick={() => setMenu('readme')}>README</button> <button onClick={() => setMenu('help')}>Help</button> <button onClick={() => setMenu('settings')}>Settings</button></p>
 <p><button disabled={!provider} onClick={async () => {
          try {
            download(await provider.blob(selected), selected.split('/').pop());
          } catch (e) {
            setError(e.message);
          }
        }}>Download selected map</button></p>
 {version !== 'legacy' && <a href={base + 'manual/' + version + '.zip'} download>Download original ZIP</a>}
 <p><button onClick={() => navigator.clipboard.writeText(location.href)}>Copy share link</button></p><h4>Maps</h4><button disabled={!provider} onClick={()=>downloadGroup(version === "legacy" ? "archived_maps/" : "maps/")}>Download maps folder</button>{maps.map(p => <button key={p} style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        background: p === selected ? '#094771' : undefined
      }} onClick={() => {
        setMenu('map');
        setSelected(p);
      }}>{p.replace(/^(maps|archived_maps)\//, '')}</button>)}
 <h4>Assets</h4><button disabled={!provider} onClick={()=>downloadGroup("tiles/")}>Download tiles folder</button>{files.map(p => <button key={p} style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        overflowWrap: 'anywhere'
      }} onClick={() => inspect(p)}>{p}</button>)}
 </aside><main style={{
      flex: 1,
      minWidth: 0,
      position: 'relative',
      overflow: 'auto'
    }}>
 {status && <p role="status">{status}</p>}{error && <p role="alert" style={{
        color: '#ffaaaa',
        padding: 20
      }}>{error}</p>}
 {menu === 'readme' ? <ReadmeViewer src={base + 'README.md'} /> : menu === 'help' ? <ReadmeViewer src={base + 'HELP.md'} /> : menu === 'settings' ? <SettingsViewer /> : preview ? <div style={{
        padding: 20
      }}><h3>{preview.path}</h3><button onClick={() => download(new Blob([preview.text]), preview.path.split('/').pop())}>Download file</button>{preview.path.endsWith('.svg') ? <SvgPreview text={preview.text} /> : <pre style={{
          whiteSpace: 'pre-wrap'
        }}>{preview.text}</pre>}</div> : view && <><small style={{
          position: 'absolute',
          zIndex: 3
        }}>Biome species lists use current reference metadata. Legacy artwork has verified GID coverage; historical visual fidelity is not fully verified.</small><MapCanvas key={view.key} mapData={view.data} sprites={view.sprites} mobSprites={emptyMobSprites} mapKey={view.key} mapId={view.id} hasMap={id => provider.has("maps/" + id + ".tmj")} cameraTarget={cameraTarget} onCameraTargetApplied={() => setCameraTarget(null)} onMapChange={f => {
          warpPoint.current = f.warpPoint;
          setCameraTarget(f.cameraTarget || null);
          setSelected('maps/' + f.mapId + '.tmj');
        }} /></>}
 </main></div>;
}
function SvgPreview({
  text
}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([text], {
      type: 'image/svg+xml'
    }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [text]);
  return <img src={url} alt="Archive SVG" style={{
    maxWidth: '100%',
    maxHeight: '75vh'
  }} />;
}
