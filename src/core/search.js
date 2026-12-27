/**
 * Offline-first Place & Coordinate Search Engine.
 * Searches IndexedDB places (saved pins, built-in POIs, downloaded region POIs)
 * and parses direct coordinates offline; optionally queries Nominatim when online.
 */

import { getAllPlaces, savePlace } from './db.js';
import { haversineDistance, parseCoordsQuery, formatCoords } from './geo.js';

export async function searchPlaces(query, referencePoint, { offlineMode = false, category = null } = {}) {
  const trimmed = (query || '').trim();
  const qLower = trimmed.toLowerCase();

  const results = [];

  // 1. Direct coordinate match (works 100% offline)
  const coords = parseCoordsQuery(trimmed);
  if (coords) {
    results.push({
      id: `coord-${coords.lat.toFixed(5)}-${coords.lng.toFixed(5)}`,
      name: formatCoords(coords.lat, coords.lng),
      address: 'GPS Coordinates',
      category: 'custom',
      lat: coords.lat,
      lng: coords.lng,
      isSaved: false,
      source: 'coords',
      distance: referencePoint ? haversineDistance(referencePoint, coords) : 0,
      score: 1000,
    });
  }

  // 2. Local IndexedDB places (saved + built-in + downloaded region POIs)
  const allPlaces = await getAllPlaces();
  for (const p of allPlaces) {
    if (category && category !== 'all') {
      if (category === 'saved' && !p.isSaved) continue;
      if (category !== 'saved' && p.category !== category) continue;
    }

    let score = 0;
    if (!qLower) {
      score = p.isSaved ? 120 : 60;
    } else {
      const nameL = (p.name || '').toLowerCase();
      const addrL = (p.address || '').toLowerCase();
      const catL = (p.category || '').toLowerCase();
      const notesL = (p.notes || '').toLowerCase();

      if (nameL === qLower) score = 500;
      else if (nameL.startsWith(qLower)) score = 350;
      else if (nameL.includes(qLower)) score = 220;
      else if (addrL.includes(qLower)) score = 150;
      else if (catL.includes(qLower) || notesL.includes(qLower)) score = 100;
      else continue;

      if (p.isSaved) score += 45;
    }

    const dist = referencePoint ? haversineDistance(referencePoint, p) : 0;
    results.push({
      ...p,
      source: p.isSaved ? 'saved' : 'offline-poi',
      distance: dist,
      score: score - Math.min(80, dist / 250),
    });
  }

  results.sort((a, b) => b.score - a.score);

  // 3. Optional online Nominatim lookup when online and query is specific
  if (!offlineMode && navigator.onLine && trimmed.length >= 3 && !coords && results.length < 5) {
    try {
      const onlineHits = await fetchNominatim(trimmed, referencePoint);
      for (const hit of onlineHits) {
        const duplicate = results.some((r) => haversineDistance(r, hit) < 60);
        if (!duplicate) {
          results.push(hit);
        }
      }
    } catch {
      // Ignore network failure gracefully
    }
  }

  return results.slice(0, 12);
}

async function fetchNominatim(query, referencePoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    let url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`;
    if (referencePoint) {
      const d = 0.25;
      url += `&viewbox=${referencePoint.lng - d},${referencePoint.lat + d},${referencePoint.lng + d},${referencePoint.lat - d}`;
    }
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const items = await res.json();
    return items.map((item) => {
      const lat = parseFloat(item.lat);
      const lng = parseFloat(item.lon);
      const shortName = item.name || item.display_name.split(',')[0];
      return {
        id: `nom-${item.place_id}`,
        name: shortName,
        address: item.display_name,
        category: 'landmark',
        lat,
        lng,
        notes: 'Cached from online search',
        isSaved: false,
        source: 'online',
        distance: referencePoint ? haversineDistance(referencePoint, { lat, lng }) : 0,
        score: 50,
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cache an online search result locally so it becomes searchable offline later.
 */
export async function cacheSearchResult(place) {
  if (!place || place.source !== 'online') return;
  await savePlace({
    id: place.id,
    name: place.name,
    address: place.address,
    category: place.category || 'landmark',
    lat: place.lat,
    lng: place.lng,
    notes: place.notes || '',
    isSaved: false,
    isBuiltIn: false,
    createdAt: Date.now(),
  }).catch(() => {});
}
