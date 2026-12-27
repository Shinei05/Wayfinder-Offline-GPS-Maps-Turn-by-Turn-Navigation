/**
 * Geodesic, tile-math, and formatting utilities for Wayfinder Offline GPS.
 */

const EARTH_RADIUS = 6371000; // meters
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Great-circle Haversine distance in meters between two { lat, lng } points.
 */
export function haversineDistance(a, b) {
  const dLat = (b.lat - a.lat) * DEG2RAD;
  const dLng = (b.lng - a.lng) * DEG2RAD;
  const lat1 = a.lat * DEG2RAD;
  const lat2 = b.lat * DEG2RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Initial bearing in degrees (0-360, clockwise from true north) from a to b.
 */
export function computeBearing(a, b) {
  const lat1 = a.lat * DEG2RAD;
  const lat2 = b.lat * DEG2RAD;
  const dLng = (b.lng - a.lng) * DEG2RAD;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

/**
 * Signed turn angle in degrees (-180 to +180) from bearing1 to bearing2.
 * Positive = right turn, negative = left turn.
 */
export function turnAngle(bearing1, bearing2) {
  let diff = ((bearing2 - bearing1 + 540) % 360) - 180;
  return diff;
}

/**
 * Compass cardinal direction (N, NE, E, SE, S, SW, W, NW) from bearing degrees.
 */
export function bearingToCardinal(deg) {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const idx = Math.round(((deg % 360) / 45)) % 8;
  return dirs[idx];
}

export function bearingToShortCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) / 45)) % 8;
  return dirs[idx];
}

/**
 * Shortest-arc angular interpolation between two bearings in degrees (0-360).
 */
export function lerpAngle(fromDeg, toDeg, t) {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return (fromDeg + diff * t + 360) % 360;
}

/**
 * Precompute cumulative distances & segment bearings once for O(log N) per-frame sampling.
 */
export function buildIndexedPath(coords) {
  const n = coords ? coords.length : 0;
  if (n === 0) return { coords: [], cumDist: [], bearings: [], totalLength: 0 };

  const cumDist = new Float64Array(n);
  const bearings = new Float32Array(Math.max(1, n - 1));
  let total = 0;

  for (let i = 0; i < n - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const d = haversineDistance(a, b);
    bearings[i] = computeBearing(a, b);
    total += d;
    cumDist[i + 1] = total;
  }

  return { coords, cumDist, bearings, totalLength: total };
}

/**
 * O(log N) binary-search point sampler along an indexed path (zero trig per frame).
 */
export function sampleIndexedPath(indexed, targetDistMeters) {
  const { coords, cumDist, bearings, totalLength } = indexed;
  const n = coords.length;
  if (n === 0) return null;
  if (n === 1 || totalLength === 0) {
    return { lat: coords[0].lat, lng: coords[0].lng, bearing: 0, segmentIndex: 0, finished: true };
  }

  if (targetDistMeters >= totalLength) {
    const last = coords[n - 1];
    return {
      lat: last.lat,
      lng: last.lng,
      bearing: bearings[n - 2],
      segmentIndex: n - 2,
      finished: true,
    };
  }

  const d = Math.max(0, targetDistMeters);
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumDist[mid] <= d) lo = mid;
    else hi = mid - 1;
  }

  const segStart = cumDist[lo];
  const segLen = cumDist[lo + 1] - segStart;
  const ratio = segLen > 0 ? (d - segStart) / segLen : 0;
  const a = coords[lo];
  const b = coords[lo + 1];

  return {
    lat: a.lat + (b.lat - a.lat) * ratio,
    lng: a.lng + (b.lng - a.lng) * ratio,
    bearing: bearings[lo],
    segmentIndex: lo,
    finished: false,
  };
}

/**
 * Interpolate a point along a polyline at a given distance (meters) from start.
 * Returns { lat, lng, bearing, segmentIndex, finished }.
 */
export function interpolateAlongPath(coords, targetDistMeters) {
  return sampleIndexedPath(buildIndexedPath(coords), targetDistMeters);
}

/**
 * Total path length in meters for an array of { lat, lng }.
 */
export function polylineLength(coords) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineDistance(coords[i - 1], coords[i]);
  }
  return total;
}

/**
 * Slippy map tile X/Y for given lat, lng, zoom.
 */
export function latLngToTile(lat, lng, zoom) {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = clampedLat * DEG2RAD;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
    z: zoom,
  };
}

/**
 * Enumerate all { x, y, z } tiles inside a geographic bounding box across zoom levels.
 */
export function getTilesInBounds(bounds, minZoom, maxZoom, maxTilesLimit = 2500) {
  const tiles = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const nw = latLngToTile(bounds.north, bounds.west, z);
    const se = latLngToTile(bounds.south, bounds.east, z);
    for (let x = nw.x; x <= se.x; x++) {
      for (let y = nw.y; y <= se.y; y++) {
        tiles.push({ x, y, z });
        if (tiles.length >= maxTilesLimit) {
          return { tiles, truncated: true };
        }
      }
    }
  }
  return { tiles, truncated: false };
}

/**
 * Count tiles in bounding box without allocating full array.
 */
export function countTilesInBounds(bounds, minZoom, maxZoom) {
  let count = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const nw = latLngToTile(bounds.north, bounds.west, z);
    const se = latLngToTile(bounds.south, bounds.east, z);
    count += (se.x - nw.x + 1) * (se.y - nw.y + 1);
  }
  return count;
}

/**
 * Format distance cleanly (e.g., "180 m", "1.4 km").
 */
export function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) {
    if (meters < 50) return `${Math.round(meters)} m`;
    return `${Math.round(meters / 10) * 10} m`;
  }
  const km = meters / 1000;
  return km >= 10 ? `${km.toFixed(1)} km` : `${km.toFixed(2)} km`;
}

/**
 * Format duration in seconds into human-friendly string ("4 min", "1 hr 12 min").
 */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 min';
  const totalMin = Math.max(1, Math.round(seconds / 60));
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs} hr ${mins} min` : `${hrs} hr`;
}

/**
 * Format stopwatch timer mm:ss or hh:mm:ss.
 */
export function formatStopwatch(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/**
 * Format ETA clock time (e.g., "2:45 PM").
 */
export function formatETA(secondsFromNow) {
  const eta = new Date(Date.now() + Math.max(0, secondsFromNow) * 1000);
  return eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * Format bytes into KB / MB.
 */
export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Format lat/lng cleanly.
 */
export function formatCoords(lat, lng) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * Parse a direct coordinate query like "14.5547, 121.0244" or "14.5547 121.0244".
 */
export function parseCoordsQuery(raw) {
  if (!raw) return null;
  const match = raw.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lng = parseFloat(match[2]);
  if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return null;
}
