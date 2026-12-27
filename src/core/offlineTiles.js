/**
 * High-performance Offline-first Leaflet tile layer & region downloader.
 * Optimizations:
 * - In-memory LRU ObjectURL cache (zero IDB roundtrip on recent pan/zoom)
 * - Cached offline fallback tiles (2 per zoom level, zero per-tile PNG encoding)
 * - Async off-thread image decoding (img.decoding = 'async')
 * - In-flight fetch deduplication & idle-scheduled passive IDB writes
 * - keepBuffer: 4 & updateWhenZooming: false for stutter-free panning/zooming
 */

import L from 'leaflet';
import { getTile, putTile, saveRegion, saveRoadGraph, savePlacesBatch } from './db.js';
import { getTilesInBounds, haversineDistance } from './geo.js';

const OSMFR_SUBDOMAINS = ['a', 'b', 'c'];

export function buildTileUrl(z, x, y, provider = 'osm') {
  if (provider === 'osmfr') {
    const s = OSMFR_SUBDOMAINS[(x + y) % OSMFR_SUBDOMAINS.length];
    return `https://${s}.tile.openstreetmap.fr/osmfr/${z}/${x}/${y}.png`;
  }
  if (provider === 'arcgis') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`;
  }
  // OpenStreetMap Standard — lossless PNG, crisp labels & full building footprints up to z19
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}

// --- In-memory LRU ObjectURL cache for instant zero-jank tile reuse ---
const MAX_MEM_TILES = 300;
const memoryTileCache = new Map(); // key -> objectUrl
const inFlightFetches = new Map(); // key -> Promise<string | null>

function getMemTile(key) {
  const url = memoryTileCache.get(key);
  if (!url) return null;
  memoryTileCache.delete(key);
  memoryTileCache.set(key, url);
  return url;
}

function setMemTile(key, blob) {
  const existing = memoryTileCache.get(key);
  if (existing) {
    memoryTileCache.delete(key);
    memoryTileCache.set(key, existing);
    return existing;
  }
  const url = URL.createObjectURL(blob);
  memoryTileCache.set(key, url);
  if (memoryTileCache.size > MAX_MEM_TILES) {
    const oldestKey = memoryTileCache.keys().next().value;
    const oldestUrl = memoryTileCache.get(oldestKey);
    memoryTileCache.delete(oldestKey);
    if (oldestUrl) URL.revokeObjectURL(oldestUrl);
  }
  return url;
}

export function clearMemoryTileCache() {
  for (const url of memoryTileCache.values()) {
    URL.revokeObjectURL(url);
  }
  memoryTileCache.clear();
}

// --- Cached 2x HiDPI Offline Fallback Tile Generator (max 2 canvases per zoom level) ---
const fallbackTileCache = new Map();

function getOfflineFallbackTile(z, x, y) {
  const parity = (x + y) & 1;
  const cacheKey = `${z}:${parity}`;
  const cached = fallbackTileCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);

  ctx.fillStyle = '#F2F3F5';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(60, 64, 67, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(256, 0);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 256);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();

  ctx.fillStyle = 'rgba(95, 99, 104, 0.14)';
  for (let gx = 64; gx < 256; gx += 64) {
    for (let gy = 64; gy < 256; gy += 64) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (parity === 0) {
    ctx.fillStyle = 'rgba(95, 99, 104, 0.36)';
    ctx.font = '500 10px Inter, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Offline tile · z${z}`, 128, 125);
    ctx.fillStyle = 'rgba(95, 99, 104, 0.26)';
    ctx.font = '400 9px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('Download region for street map', 128, 140);
  }

  const dataUrl = canvas.toDataURL('image/png');
  fallbackTileCache.set(cacheKey, dataUrl);
  return dataUrl;
}

// Schedule passive IndexedDB writes during idle frames to prevent frame drops during panning
const scheduleIdle =
  typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
    ? (fn) => window.requestIdleCallback(fn, { timeout: 1500 })
    : (fn) => setTimeout(fn, 60);

/**
 * Custom Leaflet TileLayer with HiDPI Retina support, lossless PNG tiles,
 * RAM LRU cache, IndexedDB persistence, and async image decoding.
 */
export class OfflineTileLayer extends L.TileLayer {
  constructor(options = {}) {
    super('', {
      minZoom: 3,
      maxZoom: 19,
      maxNativeZoom: 19,
      detectRetina: true,
      keepBuffer: 4,
      updateWhenZooming: false,
      updateWhenIdle: false,
      attribution: '&copy; OpenStreetMap contributors · Wayfinder Offline',
      ...options,
    });
    this._offlineMode = Boolean(options.offlineMode);
    this._onTileActivity = options.onTileActivity || null;
  }

  setOfflineMode(enabled) {
    if (this._offlineMode === Boolean(enabled)) return;
    this._offlineMode = Boolean(enabled);
    this.redraw();
  }

  isOfflineEffective() {
    return this._offlineMode || !navigator.onLine;
  }

  createTile(coords, done) {
    const img = document.createElement('img');
    img.alt = '';
    img.setAttribute('role', 'presentation');
    img.className = 'leaflet-tile';
    img.decoding = 'async';

    // Apply Leaflet's detectRetina zoomOffset so HiDPI phones load 2x-density tiles
    const z = this._getZoomForUrl();
    const { x, y } = coords;
    const n = Math.pow(2, z);
    const wrappedX = ((x % n) + n) % n;

    if (y < 0 || y >= n || z < 0 || z > 19) {
      img.src = getOfflineFallbackTile(z, wrappedX, y);
      done(null, img);
      return img;
    }

    const key = `${z}/${wrappedX}/${y}`;

    // 0. Ultra-fast synchronous RAM LRU hit (<0.1ms)
    const memUrl = getMemTile(key);
    if (memUrl) {
      img.onload = () => {
        if (this._onTileActivity) this._onTileActivity('cache');
        done(null, img);
      };
      img.onerror = () => {
        img.src = getOfflineFallbackTile(z, wrappedX, y);
        done(null, img);
      };
      img.src = memUrl;
      return img;
    }

    this._loadTileAsync(img, key, z, wrappedX, y, done);
    return img;
  }

  async _loadTileAsync(img, key, z, x, y, done) {
    try {
      // 1. Check IndexedDB cache
      const cached = await getTile(z, x, y);
      if (cached && cached.blob) {
        const url = setMemTile(key, cached.blob);
        img.onload = () => {
          if (this._onTileActivity) this._onTileActivity('cache');
          done(null, img);
        };
        img.onerror = () => {
          img.src = getOfflineFallbackTile(z, x, y);
          done(null, img);
        };
        img.src = url;
        return;
      }

      // 2. If offline, render cached fallback canvas tile immediately
      if (this.isOfflineEffective()) {
        img.onload = () => {
          if (this._onTileActivity) this._onTileActivity('fallback');
          done(null, img);
        };
        img.src = getOfflineFallbackTile(z, x, y);
        return;
      }

      // 3. Online: deduplicated network fetch + RAM cache + idle IndexedDB save
      let promise = inFlightFetches.get(key);
      if (!promise) {
        promise = this._fetchAndCache(key, z, x, y).finally(() => {
          inFlightFetches.delete(key);
        });
        inFlightFetches.set(key, promise);
      }

      const url = await promise;
      if (url) {
        img.onload = () => {
          if (this._onTileActivity) this._onTileActivity('network');
          done(null, img);
        };
        img.onerror = () => {
          img.src = getOfflineFallbackTile(z, x, y);
          done(null, img);
        };
        img.src = url;
      } else {
        img.onload = () => {
          if (this._onTileActivity) this._onTileActivity('fallback');
          done(null, img);
        };
        img.src = getOfflineFallbackTile(z, x, y);
      }
    } catch {
      img.src = getOfflineFallbackTile(z, x, y);
      done(null, img);
    }
  }

  async _fetchAndCache(key, z, x, y) {
    let blob = await this._fetchTileBlob(z, x, y, 'osm');
    if (!blob) {
      blob = await this._fetchTileBlob(z, x, y, 'osmfr');
    }
    if (!blob) {
      blob = await this._fetchTileBlob(z, x, y, 'arcgis');
    }
    if (!blob) return null;

    const url = setMemTile(key, blob);
    // Persist to IndexedDB during browser idle time so panning stays locked at 60fps
    scheduleIdle(() => {
      putTile(z, x, y, blob, null).catch(() => {});
    });
    return url;
  }

  async _fetchTileBlob(z, x, y, provider) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const url = buildTileUrl(z, x, y, provider);
      const res = await fetch(url, { mode: 'cors', signal: controller.signal });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size < 100) return null;
      return blob;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Fetch road network and key POIs for a bounding box via Overpass API
 * so downloaded offline regions also get offline search & turn-by-turn street routing.
 */
async function fetchOverpassOfflinePack(regionId, regionName, bounds, signal) {
  const { south, west, north, east } = bounds;
  const spanLat = Math.abs(north - south);
  const spanLng = Math.abs(east - west);
  if (spanLat > 0.18 || spanLng > 0.18) {
    return { roadGraph: null, pois: [] };
  }

  const bbox = `${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}`;
  const query = `
    [out:json][timeout:12];
    (
      way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"](${bbox});
      node["name"]["amenity"~"^(fuel|hospital|clinic|restaurant|cafe|parking|bus_station|pharmacy)$"](${bbox});
      node["name"]["shop"~"^(mall|supermarket)$"](${bbox});
    );
    out body;
    >;
    out skel qt;
  `;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 14000);
  if (signal) {
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) return { roadGraph: null, pois: [] };
    const data = await res.json();
    const elements = data.elements || [];

    const nodeLookup = new Map();
    const pois = [];

    for (const el of elements) {
      if (el.type === 'node') {
        nodeLookup.set(el.id, [el.lat, el.lon]);
        if (el.tags && el.tags.name) {
          const cat = mapOsmTagToCategory(el.tags);
          pois.push({
            id: `osm-${el.id}`,
            name: el.tags.name,
            address: el.tags['addr:street']
              ? `${el.tags['addr:street']}, ${regionName}`
              : regionName,
            category: cat,
            lat: el.lat,
            lng: el.lon,
            notes: `Cached from offline region: ${regionName}`,
            isSaved: false,
            isBuiltIn: false,
            regionId,
            createdAt: Date.now(),
          });
        }
      }
    }

    const graphNodes = {};
    const edges = [];
    for (const el of elements) {
      if (el.type === 'way' && el.nodes && el.nodes.length >= 2 && el.tags?.highway) {
        const name = el.tags.name || el.tags.ref || formatHighwayLabel(el.tags.highway);
        const highway = el.tags.highway;
        const oneway = el.tags.oneway === 'yes';

        for (let i = 0; i < el.nodes.length - 1; i++) {
          const idA = `o${el.nodes[i]}`;
          const idB = `o${el.nodes[i + 1]}`;
          const coordA = nodeLookup.get(el.nodes[i]);
          const coordB = nodeLookup.get(el.nodes[i + 1]);
          if (!coordA || !coordB) continue;

          graphNodes[idA] = coordA;
          graphNodes[idB] = coordB;

          const length = haversineDistance(
            { lat: coordA[0], lng: coordA[1] },
            { lat: coordB[0], lng: coordB[1] }
          );

          edges.push({ from: idA, to: idB, name, highway, length });
          if (!oneway) {
            edges.push({ from: idB, to: idA, name, highway, length });
          }
        }
      }
    }

    const roadGraph =
      edges.length > 0
        ? {
            regionId,
            name: regionName,
            bounds,
            nodes: graphNodes,
            edges,
            isBuiltIn: false,
            updatedAt: Date.now(),
          }
        : null;

    return { roadGraph, pois: pois.slice(0, 120) };
  } catch {
    return { roadGraph: null, pois: [] };
  } finally {
    clearTimeout(timeoutId);
  }
}

function mapOsmTagToCategory(tags) {
  const a = tags.amenity || '';
  if (a === 'fuel') return 'gas';
  if (a === 'hospital' || a === 'clinic' || a === 'pharmacy') return 'hospital';
  if (a === 'parking') return 'parking';
  if (a === 'bus_station') return 'transit';
  if (a === 'restaurant' || a === 'cafe' || tags.shop === 'mall' || tags.shop === 'supermarket') return 'food';
  return 'landmark';
}

function formatHighwayLabel(hw) {
  if (hw === 'motorway' || hw === 'trunk') return 'Expressway';
  if (hw === 'primary' || hw === 'secondary') return 'Main Road';
  return 'Local Street';
}

/**
 * Download map tiles + optional offline road graph & POIs for a bounding box into IndexedDB.
 */
export async function downloadOfflineRegion({
  name,
  bounds,
  minZoom,
  maxZoom,
  includeRoadsAndPois = true,
  onProgress,
  signal,
}) {
  const regionId = `reg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const { tiles, truncated } = getTilesInBounds(bounds, minZoom, maxZoom, 1500);
  const total = tiles.length;

  let completed = 0;
  let downloaded = 0;
  let reusedFromCache = 0;
  let failed = 0;
  let totalBytes = 0;

  const CONCURRENCY = 6;
  let cursor = 0;

  const worker = async () => {
    while (cursor < total) {
      if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
      const idx = cursor++;
      const { z, x, y } = tiles[idx];

      try {
        const existing = await getTile(z, x, y);
        if (existing && existing.blob) {
          await putTile(z, x, y, existing.blob, regionId);
          reusedFromCache++;
          totalBytes += existing.size || existing.blob.size || 0;
        } else {
          let blob = null;
          for (const provider of ['osm', 'osmfr', 'arcgis']) {
            try {
              const res = await fetch(buildTileUrl(z, x, y, provider), {
                mode: 'cors',
                signal,
              });
              if (res.ok) {
                const candidate = await res.blob();
                if (candidate && candidate.size > 100) {
                  blob = candidate;
                  break;
                }
              }
            } catch (err) {
              if (err.name === 'AbortError') throw err;
            }
          }
          if (blob) {
            await putTile(z, x, y, blob, regionId);
            setMemTile(`${z}/${x}/${y}`, blob);
            downloaded++;
            totalBytes += blob.size;
          } else {
            failed++;
          }
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failed++;
      }

      completed++;
      if (onProgress) {
        onProgress({
          phase: 'tiles',
          completed,
          total,
          downloaded,
          reusedFromCache,
          failed,
          totalBytes,
          percent: Math.round((completed / Math.max(1, total)) * 90),
        });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, total)) }, () => worker()));

  let hasRoadGraph = false;
  let poiCount = 0;

  if (includeRoadsAndPois && !signal?.aborted) {
    if (onProgress) {
      onProgress({
        phase: 'roads',
        completed,
        total,
        downloaded,
        reusedFromCache,
        failed,
        totalBytes,
        percent: 94,
      });
    }
    const { roadGraph, pois } = await fetchOverpassOfflinePack(regionId, name, bounds, signal);
    if (roadGraph) {
      await saveRoadGraph(roadGraph);
      hasRoadGraph = true;
    }
    if (pois.length > 0) {
      await savePlacesBatch(pois);
      poiCount = pois.length;
    }
  }

  const region = {
    id: regionId,
    name: name.trim() || 'Saved Offline Area',
    bounds,
    minZoom,
    maxZoom,
    tileCount: downloaded + reusedFromCache,
    requestedTiles: total,
    failedTiles: failed,
    truncated,
    sizeBytes: totalBytes,
    hasRoadGraph,
    poiCount,
    downloadedAt: Date.now(),
  };

  await saveRegion(region);

  if (onProgress) {
    onProgress({
      phase: 'done',
      completed: total,
      total,
      downloaded,
      reusedFromCache,
      failed,
      totalBytes,
      percent: 100,
    });
  }

  return region;
}
