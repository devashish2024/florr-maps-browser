import { useState, useEffect, useRef, useCallback } from "react";
import MapCanvas from "./components/MapCanvas.jsx";
import FileBrowser from "./components/FileBrowser.jsx";
import TileViewer from "./components/TileViewer.jsx";
import ReadmeViewer from "./components/ReadmeViewer.jsx";
import MapListViewer from "./components/MapListViewer.jsx";
import TilesetViewer from "./components/TilesetViewer.jsx";
import SettingsViewer from "./components/SettingsViewer.jsx";
import { toMapName, compareMeta } from "./lib/maplist.js";
import { parseMapData } from "./lib/tiled.js";
import { svgToCanvasImage, imageUrlToCanvas } from "./lib/svgrender.js";
import "./App.css";
import { findMapPath, mapExtension, staticProvider, validateManifest } from './lib/archive.js';
import { MapAssets, ArchiveAssets } from './lib/assets.js';
import { getSettings, subscribeSettings } from './lib/settings.js';
const base = import.meta.env.BASE_URL;
const LEGACY_IDS = ['a', 'battle_royale', 'pvp_1', 'pvp_2', 'pvp_3', 'sewers_old'];
const NAMED_MOB_SVG_SOURCES = new Map([["dummy", "/special/dummy.svg"], ["crystal", "/special/crystal.svg"], ["oracle", "/special/oracle.svg"], ["trader", "/special/trader.svg"], ["titan", "/special/titan.svg"], ["dev", "/special/dev.png"]]);
const formatDuration = ms => {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds}s`;
  return `${minutes}m ${seconds}s`;
};
const parseProgressFraction = text => {
  const match = text?.match(/(\d+)\s*\/\s*(\d+)/);
  if (!match) return null;
  const done = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(1, done / total));
};
export default function App() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("Loading...");
  const [mapData, setMapData] = useState(null);
  const [mapList, setMapList] = useState([]);
  const [currentFile, setCurrentFile] = useState(() => {
    try {
      const raw = localStorage.getItem("visited_file");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.type === "map" && parsed.id) return parsed;
        if (parsed?.type === "archived_map" && parsed.id) return parsed;
        if (parsed?.type === "readme") return parsed;
        if (parsed?.type === "help") return parsed;
        if (parsed?.type === "settings") return parsed;
        if (parsed?.type === "tileset") return parsed;
        if (parsed?.type === "tile" && parsed.id != null) return parsed;
        if (parsed?.type === "maplist") return parsed;
      }
    } catch {/* ignore */}
    // Legacy fallback
    const visited = localStorage.getItem("visited_map");
    if (visited) return {
      type: "map",
      id: visited
    };
    return {
      type: "readme"
    };
  });
  const [sprites, setSprites] = useState(null);
  const [mobSpritesState, setMobSpritesState] = useState(null);
  const [tileFiles, setTileFiles] = useState([]);
  const [rawTileset, setRawTileset] = useState("");
  const [mapListLastFetched, setMapListLastFetched] = useState(null);
  const [panelWidth, setPanelWidth] = useState(() => {
    return parseInt(localStorage.getItem("panel_width")) || 240;
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(() => {
    return localStorage.getItem("desktop_sidebar_collapsed") === "true";
  });
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.matchMedia("(min-width: 769px)").matches;
  });
  const [archivedMapList, setArchivedMapList] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [backgroundLoadMode, setBackgroundLoadMode] = useState(false);
  const [loadStartedAt] = useState(() => Date.now());
  const [refreshStartedAt, setRefreshStartedAt] = useState(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [cameraTarget, setCameraTarget] = useState(null);
  const [manifest, setManifest] = useState(null);
  const [version, setVersion] = useState('');
  const [provider, setProvider] = useState(null);
  const [legacyProvider, setLegacyProvider] = useState(null);
  const [tilesetFiles, setTilesetFiles] = useState([]);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const assets = useRef(null);
  if (!assets.current) assets.current = {maps:new MapAssets(),archives:new ArchiveAssets()};
  const requestedFile = useRef(currentFile);
  useEffect(() => {
    const owned = assets.current;
    return () => {owned.maps.clear();owned.archives.clear();};
  }, []);
  useEffect(() => {
    const updateCacheLimit = () => assets.current.maps.setMapCacheLimit(getSettings().mapCacheLimit);
    updateCacheLimit();
    return subscribeSettings(updateCacheLimit);
  }, []);
  useEffect(() => {
    if (!loading && !refreshing) return;
    const intervalId = setInterval(() => setTimerNow(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [loading, refreshing]);
  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 769px)");
    const handleChange = event => setIsDesktop(event.matches);
    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);
  const saveVisited = file => {
    requestedFile.current = file;
    localStorage.setItem('visited_file', JSON.stringify(file));
  };
  const shareFile = useCallback(file => {
    const url = new URL(location.href);
    url.searchParams.set('version', version);
    if (file.type === 'map' || file.type === 'archived_map') {
      url.searchParams.set('map', file.id);
      url.searchParams.set('collection', file.type === 'archived_map' ? 'legacy' : 'snapshot');
      url.searchParams.delete('file');
    } else {
      url.searchParams.set('file', JSON.stringify(file));
      url.searchParams.delete('map');
    }
    return url.href;
  }, [version]);
  const readFile = useCallback(async path => {
    if (path === 'maps.txt') return new Blob([mapList.map(m => m.id).join('\n')]);
    if (path === 'README.md' || path === 'HELP.md') {
      const r = await fetch(base + path);
      if (!r.ok) throw new Error('File unavailable');
      return r.blob();
    }
    const p = path.startsWith('archived_maps/') ? legacyProvider : provider;
    if (!p) throw new Error('Assets are still loading');
    return p.blob(path);
  }, [provider, legacyProvider, mapList]);
  const handleFileSelect = useCallback(async input => {
    const file = input.mapId ? {
      type: currentFile?.type === 'archived_map' ? 'archived_map' : 'map',
      id: input.mapId
    } : input;
    if (file.type === 'tile' && file.id == null) file.id = file.tileName;
    if (file.type === 'tileset' && !file.path) file.path = tilesetFiles[0];
    const token = ++sequence.current;
    setError('');
    setStatus('Preparing selected content...');
    setRefreshing(true);
    setRefreshStartedAt(Date.now());
    try {
      if (file.type === 'map' || file.type === 'archived_map') {
        const p = file.type === 'archived_map' ? legacyProvider : provider;
        if (!p) throw new Error('Assets are still loading');
        const typeVersion = file.type === 'archived_map' ? 1 : manifest?.versions.find(v => v.id === version)?.typeVersion;
        const path = findMapPath(p, file.id, typeVersion, file.type === 'archived_map' ? 'archived_maps' : 'maps');
        if (!path) throw new Error(`Map is unavailable in this version: ${file.id}`);
        let lastProgress = 0;
        const {data,sprites:tileSprites} = await assets.current.maps.load(p,path,svgToCanvasImage,parseMapData,{
          cancelled:()=>token!==sequence.current,
          progress:(done,total)=>{
            const now=performance.now();
            if(token===sequence.current && (done===total || now-lastProgress>=75)) {
              lastProgress=now;setStatus(`Loading tiles... ${done}/${total}`);
            }
          }
        });
        if (token !== sequence.current) return;
        const warp = input.warpPoint ? data.warps.find(w=>w.name===input.warpPoint && w.warpType==='warp_destination') || data.warps.find(w=>w.name===input.warpPoint) : null;
        setCameraTarget(warp ? {x:warp.x+warp.width/2,y:warp.y+warp.height/2} : input.cameraTarget || null);
        setSprites(tileSprites);
        setMapData(data);
      } else if (file.type === 'tile') {
        const canvas = await assets.current.maps.image(provider,file.tileName || file.id,{imagewidth:512,imageheight:512},svgToCanvasImage);
        if (!canvas) throw new Error('Tile preview unavailable');
        if (token !== sequence.current) return;
        setSprites(new Map([[file.id, canvas]]));
        setCameraTarget(null);
      } else if (file.type === 'tileset') {
        const p = provider;
        const text = await p.text(file.path || tilesetFiles[0]);
        if (token !== sequence.current) return;
        setRawTileset(text);
      }
      if (token !== sequence.current) return;
      setCurrentFile(file);
      saveVisited(file);
      history.replaceState(null, '', shareFile(file));
      setLoading(false);
    } catch (error) {
      if (token === sequence.current) {
        setError(error.message);
        setLoading(false);
      }
    } finally {
      if (token === sequence.current) setRefreshing(false);
    }
  }, [provider, legacyProvider, currentFile, shareFile, tilesetFiles, manifest, version]);
  const selectionHandler = useRef(handleFileSelect);
  selectionHandler.current = handleFileSelect;
  useEffect(() => {
    fetch(base + 'manual/versions.json', {
      cache: 'no-cache'
    }).then(r => {
      if (!r.ok) throw new Error('Manifest unavailable');
      return r.json();
    }).then(validateManifest).then(m => {
      setManifest(m);
      setVersion(new URLSearchParams(location.search).get('version') === 'legacy' ? m.latest : new URLSearchParams(location.search).get('version') || m.latest);
    }).catch(e => {
      setError(e.message);
      setLoading(false);
    });
    fetch(base + 'legacy/assets.json').then(r => r.json()).then(paths => {
      setLegacyProvider(staticProvider(base, [...LEGACY_IDS.map(id => 'archived_maps/' + id + '.tmj'), ...paths]));
      setArchivedMapList(LEGACY_IDS.map(id => ({
        id,
        name: id.replaceAll('_', ' '),
        ok: true
      })));
    });
    let cancelled = false;
    (async () => {
      const index = await (await fetch(base + 'mobs/manifest.json')).json();
      const result = new Map();
      for (const [id, path] of Object.entries(index.available)) {
        try {
          const canvas = await svgToCanvasImage(await (await fetch(base + path)).text(), 256, 256);
          if (canvas) result.set(Number(id), canvas);
        } catch {/* Exact unavailable assets are listed in manifest. */}
      }
      for (const [name, path] of NAMED_MOB_SVG_SOURCES) {
        try {
          const canvas = path.endsWith('.png') ? await imageUrlToCanvas(base + path.slice(1), 256, 256) : await svgToCanvasImage(await (await fetch(base + path.slice(1))).text(), 256, 256);
          if (canvas) result.set(name, canvas);
        } catch {/* Preserve other local icons. */}
      }
      if (!cancelled) setMobSpritesState(result);
    })().catch(e => setError('Local mob artwork: ' + e.message));
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!manifest || !version) return;
    const controller = new AbortController();
    let cancelled = false;
    ++sequence.current;
    setLoading(true);
    setRefreshing(false);
    setError('');
    setMapData(null);
    setSprites(null);
    setProvider(null);
    (async () => {
      if (!manifest.versions.some(v => v.id === version)) throw new Error('Requested version is not registered');
      const selectedVersion = manifest.versions.find(v => v.id === version);
      const extension = mapExtension(selectedVersion.typeVersion);
      setStatus('Downloading selected archive...');
      const p = await assets.current.archives.load(version,base+'manual/'+version+'.zip',{signal:controller.signal});
      if (cancelled) return;
      const maps = p.paths.filter(path => path.startsWith('maps/') && path.endsWith(extension)).map(path => ({
        id: path.slice(5, -extension.length),
        path,
        extension,
        name: toMapName(path.slice(5, -extension.length)),
        ok: true,
        source: 'archive'
      })).sort(compareMeta);
      setMapList(maps);
      setMapListLastFetched(new Date().toISOString());
      setTilesetFiles(p.paths.filter(path => path.endsWith('.tsj')));
      setTileFiles(p.paths.filter(path => path.endsWith('.svg')).map(path => ({
        id: path,
        name: path
      })));
      if (getSettings().preloadAllMaps) {
        const total = maps.length;
        const initialMapId = new URLSearchParams(location.search).get('map') || requestedFile.current?.id;
        const preloadList = initialMapId
          ? [...maps.filter(map => map.id !== initialMapId),...maps.filter(map => map.id === initialMapId)]
          : maps;
        for (let index = 0; index < total; index++) {
          if (cancelled) return;
          const map = preloadList[index];
          let lastProgress = 0;
          setStatus(`Preloading maps... ${index + 1}/${total}: ${map.name}`);
          try {
            await assets.current.maps.load(p,map.path,svgToCanvasImage,parseMapData,{
              cancelled:() => cancelled,
              progress:(done,count) => {
                const now = performance.now();
                if (done === count || now - lastProgress >= 100) {
                  lastProgress = now;
                  setStatus(`Preloading maps... ${index + 1}/${total}: ${map.name} (${done}/${count} tiles)`);
                }
              }
            });
          } catch (error) {
            if (cancelled || error.name === 'AbortError') return;
            console.warn(`Could not preload map ${map.id}:`,error);
          }
        }
      }
      if (cancelled) return;
      setProvider(p);
    })().catch(e => {
      if (!cancelled) {
        setError(e.message);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      controller.abort();
      ++sequence.current;
    };
  }, [manifest, version]);
  useEffect(() => {
    if (!provider) return;
    const q = new URLSearchParams(location.search);
    let file = requestedFile.current;
    if (q.get('map')) file = {
      type: q.get('collection') === 'legacy' || q.get('version') === 'legacy' ? 'archived_map' : 'map',
      id: q.get('map')
    };else if (q.get('file')) {
      try {
        file = JSON.parse(q.get('file'));
      } catch {/* Ignore invalid saved selection. */}
    }
    if (file?.type === 'archived_map' && !legacyProvider) return;
    const typeVersion = manifest.versions.find(v => v.id === version)?.typeVersion;
    if (file?.type === 'map' && !findMapPath(provider, file.id, typeVersion)) {
      setError('Previous map is absent in this version; showing Garden or the first map.');
      const fallback = mapList.find(map => map.id === 'garden') || mapList[0];
      if (!fallback) {
        setError('No maps found in this version.');
        return;
      }
      file = {
        type: 'map',
        id: fallback.id
      };
    }
    selectionHandler.current(file || {
      type: 'readme'
    });
  }, [provider, legacyProvider, mapList, manifest, version]);
  useEffect(() => {
    const change = () => {
      const q = new URLSearchParams(location.search);
      const v = q.get('version') === 'legacy' ? manifest?.latest : q.get('version') || manifest?.latest;
      if (v !== version) setVersion(v);else if (q.get('map')) selectionHandler.current({
        type: q.get('collection') === 'legacy' || q.get('version') === 'legacy' ? 'archived_map' : 'map',
        id: q.get('map')
      });
    };
    addEventListener('popstate', change);
    return () => removeEventListener('popstate', change);
  }, [manifest, version]);
  const handleRefreshAllMaps = () => selectionHandler.current(currentFile);
  const handleRefreshAllTiles = () => selectionHandler.current(currentFile);
  const versionControl = <div style={{
    padding: '8px 12px',
    borderBottom: '1px solid #333'
  }}><select aria-label="Map version" title={version} value={version} onChange={e => setVersion(e.target.value)} style={{
      width: '100%',
      font: 'inherit',
      fontSize: 12,
      background: '#252526',
      color: '#ccc',
      border: '1px solid #444',
      padding: 4
    }}>{manifest?.versions.slice().sort((a, b) => (b.date || b.id).localeCompare(a.date || a.id)).map(v => <option key={v.id} value={v.id}>{v.label || v.date || v.id.slice(0, 10)}</option>)}</select>{currentFile?.type === 'archived_map' && <small style={{
      display: 'block',
      marginTop: 6
    }}>Legacy artwork: historical visual fidelity is not fully verified.</small>}</div>;
  const handleResizeStart = useCallback(e => {
    e.preventDefault();
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMouseMove = ev => {
      setPanelWidth(Math.max(120, Math.min(600, ev.clientX)));
    };
    const onMouseUp = ev => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      const finalWidth = Math.max(120, Math.min(600, ev.clientX));
      localStorage.setItem("panel_width", finalWidth.toString());
      removeEventListener("mousemove", onMouseMove);
      removeEventListener("mouseup", onMouseUp);
    };
    addEventListener("mousemove", onMouseMove);
    addEventListener("mouseup", onMouseUp);
  }, []);
  const toggleDesktopSidebar = useCallback(() => {
    setDesktopSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem("desktop_sidebar_collapsed", next.toString());
      return next;
    });
  }, []);
  const activeStartedAt = refreshing && refreshStartedAt ? refreshStartedAt : loadStartedAt;
  const elapsedMs = Math.max(0, timerNow - activeStartedAt);
  const progressRatio = parseProgressFraction(status);
  const etaText = progressRatio != null && progressRatio > 0.01 && progressRatio < 1 ? `Approx ${formatDuration(elapsedMs * (1 - progressRatio) / progressRatio)} remaining` : `Elapsed ${formatDuration(elapsedMs)}`;
  const showDesktopSidebar = isDesktop && !desktopSidebarCollapsed;
  return <div style={{
    display: "flex",
    width: "100%",
    height: "100%"
  }}>
      {isDesktop ? <div className={`desktop-sidebar-shell ${showDesktopSidebar ? "desktop-sidebar-shell-open" : "desktop-sidebar-shell-collapsed"}`} style={{
      width: showDesktopSidebar ? panelWidth + 4 : 0
    }}>
          <div className="desktop-sidebar-content">
            <FileBrowser mapList={mapList} archivedMapList={archivedMapList} tileFiles={tileFiles} currentFile={loading && currentFile?.type !== "help" ? {
          type: "readme"
        } : currentFile} onFileSelect={handleFileSelect} width="100%" isMobileOpen={false} onMobileClose={() => setSidebarOpen(false)} loading={loading} versionControl={versionControl} tilesetFiles={tilesetFiles} readFile={readFile} shareFile={shareFile} />
          </div>
          <div className="resize-handle" onMouseDown={showDesktopSidebar ? handleResizeStart : undefined} style={{
        width: 4,
        cursor: showDesktopSidebar ? "col-resize" : "default",
        background: "#2d2d2d",
        flexShrink: 0,
        zIndex: 5
      }} onMouseEnter={e => {
        if (showDesktopSidebar) e.currentTarget.style.background = "#007acc";
      }} onMouseLeave={e => e.currentTarget.style.background = "#2d2d2d"} />
        </div> : <FileBrowser mapList={mapList} archivedMapList={archivedMapList} tileFiles={tileFiles} currentFile={loading && currentFile?.type !== "help" ? {
      type: "readme"
    } : currentFile} onFileSelect={handleFileSelect} width={panelWidth} isMobileOpen={sidebarOpen} onMobileClose={() => setSidebarOpen(false)} loading={loading} versionControl={versionControl} tilesetFiles={tilesetFiles} readFile={readFile} shareFile={shareFile} />}
      <div style={{
      flex: 1,
      minWidth: 0,
      position: "relative",
      overflow: "hidden"
    }}>
        {error && <div role="alert" style={{
        position: 'absolute',
        bottom: 10,
        left: 40,
        zIndex: 30,
        background: '#442626',
        padding: 12
      }}>{error}<button onClick={() => setError('')}>Dismiss</button></div>}
        {isDesktop && <button className="desktop-sidebar-toggle" type="button" onClick={toggleDesktopSidebar} aria-label={showDesktopSidebar ? "Collapse sidebar" : "Expand sidebar"} title={showDesktopSidebar ? "Collapse" : "Expand"}>
            <span aria-hidden="true">{showDesktopSidebar ? "❮" : "❯"}</span>
          </button>}
        {/* Mobile hamburger */}
        <button className="sidebar-toggle" onClick={() => setSidebarOpen(true)} style={{
        display: "none",
        position: "absolute",
        top: 10,
        left: 10,
        zIndex: 15,
        background: "#2a2a2a",
        color: "#ccc",
        border: "1px solid #444",
        borderRadius: 6,
        padding: "6px 10px",
        fontSize: 18,
        cursor: "pointer",
        fontFamily: "Game, Ubuntu, sans-serif",
        lineHeight: 1
      }}>
          ☰
        </button>

        {(loading && currentFile?.type !== "help" && currentFile?.type !== "settings" || !loading && currentFile?.type === "readme") && <ReadmeViewer src={base + "README.md"} />}
        {currentFile?.type === "help" && <ReadmeViewer src={base + "HELP.md"} />}
        {!loading && (currentFile?.type === "map" || currentFile?.type === "archived_map") && mapData && sprites && <MapCanvas mapData={mapData} sprites={sprites} mobSprites={mobSpritesState} mapKey={(currentFile?.type === 'archived_map' ? 'legacy' : version) + ':' + currentFile?.id} mapId={currentFile?.id} hasMap={id => findMapPath(currentFile?.type === 'archived_map' ? legacyProvider : provider, id, currentFile?.type === 'archived_map' ? 1 : manifest?.versions.find(v => v.id === version)?.typeVersion, currentFile?.type === 'archived_map' ? 'archived_maps' : 'maps') !== null} onMapChange={handleFileSelect} cameraTarget={cameraTarget} onCameraTargetApplied={() => setCameraTarget(null)} />}
        {!loading && currentFile?.type === "tile" && sprites && <TileViewer tileId={currentFile.id} sprites={sprites} />}
        {!loading && currentFile?.type === "tileset" && <TilesetViewer tileFiles={tileFiles} rawTileset={rawTileset} fileName={currentFile?.path || "tileset.tsj"} onRefreshAllTiles={handleRefreshAllTiles} />}
        {currentFile?.type === "settings" && <SettingsViewer />}
        {!loading && currentFile?.type === "maplist" && <MapListViewer mapList={mapList} archivedMapList={archivedMapList} mapListLastFetched={mapListLastFetched} onFileSelect={handleFileSelect} onRefreshAllMaps={handleRefreshAllMaps} />}
        {(loading && !backgroundLoadMode) && <div className="loading-overlay" role="status" aria-live="polite">
            <div className="loading-panel">
              <div className="loading-spinner" aria-hidden="true" />
              <div className="loading-title">
                {loading ? "Loading map assets..." : "Refreshing content..."}
              </div>
              <div className="loading-status">{status}</div>
              <div className="loading-eta">{etaText}</div>
              {loading && <>
                  <div className="loading-hint">
                    First load may take a moment. Cached data will be much faster next time.
                  </div>
                  <button className="loading-link-btn" type="button" onClick={() => setBackgroundLoadMode(true)}>
                    Load in background
                  </button>
                </>}
            </div>
          </div>}
        {refreshing && !loading && <div className="map-loading-chip" role="status" aria-live="polite">{status}</div>}
        {loading && backgroundLoadMode && <button type="button" className="background-loading-chip" onClick={() => setBackgroundLoadMode(false)} aria-label="Show loading progress">
            Loading in background... {etaText} (view progress)
          </button>}
      </div>
    </div>;
}
