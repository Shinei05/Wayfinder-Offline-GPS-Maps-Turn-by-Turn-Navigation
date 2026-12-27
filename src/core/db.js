/**
 * High-performance IndexedDB offline persistence layer for Wayfinder.
 * Features single-transaction atomic tile puts, in-memory metadata caches for
 * places/regions/roadGraphs, and zero-blob-scan tile statistics.
 */

const DB_NAME = 'wayfinder_offline_db';
const DB_VERSION = 3;

const STORES = {
  TILES: 'tiles',
  REGIONS: 'regions',
  PLACES: 'places',
  TRIPS: 'trips',
  ROUTES: 'routes',
  ROAD_GRAPHS: 'roadGraphs',
  SETTINGS: 'settings',
};

let dbPromise = null;

// In-memory read-through caches to eliminate IndexedDB latency on hot paths
let placesCache = null;
let regionsCache = null;
let roadGraphsCache = null;
let tileStatsCache = null;

// Lightweight change listeners so routing/UI can invalidate derived structures
const graphChangeListeners = new Set();
export function onRoadGraphsChanged(fn) {
  graphChangeListeners.add(fn);
  return () => graphChangeListeners.delete(fn);
}
function notifyRoadGraphsChanged() {
  roadGraphsCache = null;
  for (const fn of graphChangeListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.TILES)) {
        const tileStore = db.createObjectStore(STORES.TILES, { keyPath: 'key' });
        tileStore.createIndex('cachedAt', 'cachedAt', { unique: false });
      } else if (event.oldVersion < 3) {
        event.target.transaction.objectStore(STORES.TILES).clear();
      }
      if (!db.objectStoreNames.contains(STORES.REGIONS)) {
        db.createObjectStore(STORES.REGIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.PLACES)) {
        const placeStore = db.createObjectStore(STORES.PLACES, { keyPath: 'id' });
        placeStore.createIndex('category', 'category', { unique: false });
        placeStore.createIndex('isSaved', 'isSaved', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.TRIPS)) {
        const tripStore = db.createObjectStore(STORES.TRIPS, { keyPath: 'id' });
        tripStore.createIndex('startedAt', 'startedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.ROUTES)) {
        const routeStore = db.createObjectStore(STORES.ROUTES, { keyPath: 'id' });
        routeStore.createIndex('cachedAt', 'cachedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.ROAD_GRAPHS)) {
        db.createObjectStore(STORES.ROAD_GRAPHS, { keyPath: 'regionId' });
      }
      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

async function runTx(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = fn(store, tx);
    } catch (err) {
      reject(err);
      return;
    }

    if (result && typeof result.onsuccess !== 'undefined') {
      result.onsuccess = () => resolve(result.result);
      result.onerror = () => reject(result.error);
    } else {
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
    }
  });
}

// --- Tiles (Single-transaction atomic puts + running stats cache) ---

export async function getTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  return runTx(STORES.TILES, 'readonly', (store) => store.get(key));
}

export async function putTile(z, x, y, blob, regionId = null) {
  const key = `${z}/${x}/${y}`;
  const db = await openDB();
  const size = blob?.size || 0;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.TILES, 'readwrite');
    const store = tx.objectStore(STORES.TILES);
    const getReq = store.get(key);

    getReq.onsuccess = () => {
      const existing = getReq.result;
      const regionIds = existing?.regionIds ? [...existing.regionIds] : [];
      if (regionId && !regionIds.includes(regionId)) {
        regionIds.push(regionId);
      }

      const record = {
        key,
        z,
        x,
        y,
        blob,
        size,
        regionIds,
        cachedAt: Date.now(),
      };

      store.put(record);

      // Update running in-memory stats without scanning the store
      if (tileStatsCache) {
        if (!existing) {
          tileStatsCache.count += 1;
          tileStatsCache.totalBytes += size;
        } else {
          tileStatsCache.totalBytes += size - (existing.size || 0);
        }
      }

      tx.oncomplete = () => resolve(record);
    };

    getReq.onerror = () => reject(getReq.error);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getTileStats(forceRefresh = false) {
  if (tileStatsCache && !forceRefresh) {
    return { ...tileStatsCache };
  }
  const db = await openDB();
  const stats = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.TILES, 'readonly');
    const store = tx.objectStore(STORES.TILES);
    let count = 0;
    let totalBytes = 0;
    const req = store.openCursor();
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        count++;
        totalBytes += cursor.value.size || 0;
        cursor.continue();
      } else {
        resolve({ count, totalBytes });
      }
    };
    req.onerror = () => reject(req.error);
  });
  tileStatsCache = stats;
  return { ...stats };
}

export async function deleteTilesForRegion(regionId) {
  const db = await openDB();
  const deleted = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.TILES, 'readwrite');
    const store = tx.objectStore(STORES.TILES);
    const req = store.openCursor();
    let count = 0;
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const val = cursor.value;
        if (val.regionIds && val.regionIds.includes(regionId)) {
          const remaining = val.regionIds.filter((id) => id !== regionId);
          if (remaining.length === 0) {
            cursor.delete();
            count++;
          } else {
            val.regionIds = remaining;
            cursor.update(val);
          }
        }
        cursor.continue();
      } else {
        resolve(count);
      }
    };
    req.onerror = () => reject(req.error);
  });
  tileStatsCache = null;
  return deleted;
}

export async function clearAutoCachedTiles() {
  const db = await openDB();
  const deleted = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.TILES, 'readwrite');
    const store = tx.objectStore(STORES.TILES);
    const req = store.openCursor();
    let count = 0;
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const val = cursor.value;
        if (!val.regionIds || val.regionIds.length === 0) {
          cursor.delete();
          count++;
        }
        cursor.continue();
      } else {
        resolve(count);
      }
    };
    req.onerror = () => reject(req.error);
  });
  tileStatsCache = null;
  return deleted;
}

// --- Offline Regions (Cached in RAM) ---

export async function getAllRegions() {
  if (regionsCache) return regionsCache;
  const list = (await runTx(STORES.REGIONS, 'readonly', (store) => store.getAll())) || [];
  regionsCache = list.sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
  return regionsCache;
}

export async function saveRegion(region) {
  regionsCache = null;
  return runTx(STORES.REGIONS, 'readwrite', (store) => store.put(region));
}

export async function deleteRegion(regionId) {
  regionsCache = null;
  await deleteTilesForRegion(regionId);
  await runTx(STORES.REGIONS, 'readwrite', (store) => store.delete(regionId));
  await runTx(STORES.ROAD_GRAPHS, 'readwrite', (store) => store.delete(regionId));
  notifyRoadGraphsChanged();
}

// --- Places (Read-through RAM cache for <0.5ms instant search) ---

export async function getAllPlaces() {
  if (placesCache) return placesCache;
  placesCache = (await runTx(STORES.PLACES, 'readonly', (store) => store.getAll())) || [];
  return placesCache;
}

export async function savePlace(place) {
  await runTx(STORES.PLACES, 'readwrite', (store) => store.put(place));
  if (placesCache) {
    const idx = placesCache.findIndex((p) => p.id === place.id);
    if (idx >= 0) placesCache[idx] = place;
    else placesCache.push(place);
  }
}

export async function savePlacesBatch(places) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.PLACES, 'readwrite');
    const store = tx.objectStore(STORES.PLACES);
    for (const p of places) {
      store.put(p);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  placesCache = null;
}

export async function deletePlace(id) {
  await runTx(STORES.PLACES, 'readwrite', (store) => store.delete(id));
  if (placesCache) {
    placesCache = placesCache.filter((p) => p.id !== id);
  }
}

// --- Recorded Trips ---

export async function getAllTrips() {
  const trips = (await runTx(STORES.TRIPS, 'readonly', (store) => store.getAll())) || [];
  return trips.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}

export async function saveTrip(trip) {
  return runTx(STORES.TRIPS, 'readwrite', (store) => store.put(trip));
}

export async function deleteTrip(id) {
  return runTx(STORES.TRIPS, 'readwrite', (store) => store.delete(id));
}

// --- Cached Routes ---

export async function getAllCachedRoutes() {
  return (await runTx(STORES.ROUTES, 'readonly', (store) => store.getAll())) || [];
}

export async function saveCachedRoute(route) {
  return runTx(STORES.ROUTES, 'readwrite', (store) => store.put(route));
}

// --- Offline Road Graphs (Cached in RAM) ---

export async function getAllRoadGraphs() {
  if (roadGraphsCache) return roadGraphsCache;
  roadGraphsCache = (await runTx(STORES.ROAD_GRAPHS, 'readonly', (store) => store.getAll())) || [];
  return roadGraphsCache;
}

export async function saveRoadGraph(graph) {
  await runTx(STORES.ROAD_GRAPHS, 'readwrite', (store) => store.put(graph));
  notifyRoadGraphsChanged();
}

// --- Settings ---

export async function getSetting(key, fallback = null) {
  const row = await runTx(STORES.SETTINGS, 'readonly', (store) => store.get(key));
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  return runTx(STORES.SETTINGS, 'readwrite', (store) => store.put({ key, value }));
}
