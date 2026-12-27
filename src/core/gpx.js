/**
 * Standards-compliant GPX 1.1 export & import for recorded GPS trips.
 */

import { haversineDistance } from './geo.js';

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Serialize a recorded trip into a GPX 1.1 XML string.
 */
export function tripToGPX(trip) {
  const name = escapeXml(trip.name || 'Wayfinder Trip');
  const timeIso = new Date(trip.startedAt || Date.now()).toISOString();

  const trkpts = (trip.points || [])
    .map((pt) => {
      const eleTag = Number.isFinite(pt.alt) ? `<ele>${pt.alt.toFixed(1)}</ele>` : '';
      const timeTag = `<time>${new Date(pt.ts || Date.now()).toISOString()}</time>`;
      const speedTag = Number.isFinite(pt.speed)
        ? `<extensions><speed>${pt.speed.toFixed(2)}</speed></extensions>`
        : '';
      return `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}">${eleTag}${timeTag}${speedTag}</trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Wayfinder Offline GPS"
  xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${name}</name>
    <time>${timeIso}</time>
  </metadata>
  <trk>
    <name>${name}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

/**
 * Trigger browser download of a trip as a .gpx file.
 */
export function downloadTripGPX(trip) {
  const xml = tripToGPX(trip);
  const blob = new Blob([xml], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const safeName = (trip.name || 'wayfinder-trip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName || 'trip'}.gpx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Parse an uploaded .gpx XML file into a normalized Trip object.
 */
export function parseGPX(xmlText, fallbackName = 'Imported GPX Track') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid GPX XML file');
  }

  const nameNode = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
  const name = nameNode?.textContent?.trim() || fallbackName.replace(/\.gpx$/i, '');

  let ptNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (ptNodes.length === 0) {
    ptNodes = Array.from(doc.querySelectorAll('rtept'));
  }
  if (ptNodes.length === 0) {
    ptNodes = Array.from(doc.querySelectorAll('wpt'));
  }
  if (ptNodes.length < 2) {
    throw new Error('GPX file must contain at least 2 trackpoints');
  }

  const points = ptNodes
    .map((node, idx) => {
      const lat = parseFloat(node.getAttribute('lat'));
      const lng = parseFloat(node.getAttribute('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const eleText = node.querySelector('ele')?.textContent;
      const timeText = node.querySelector('time')?.textContent;
      const ts = timeText ? Date.parse(timeText) : Date.now() + idx * 1000;
      return {
        lat,
        lng,
        alt: eleText ? parseFloat(eleText) : null,
        speed: 0,
        accuracy: 10,
        ts: Number.isFinite(ts) ? ts : Date.now() + idx * 1000,
      };
    })
    .filter(Boolean);

  let distanceMeters = 0;
  let maxSpeedKmh = 0;
  for (let i = 1; i < points.length; i++) {
    const d = haversineDistance(points[i - 1], points[i]);
    distanceMeters += d;
    const dt = (points[i].ts - points[i - 1].ts) / 1000;
    if (dt > 0 && d < 500) {
      const kmh = (d / dt) * 3.6;
      points[i].speed = d / dt;
      if (kmh < 220 && kmh > maxSpeedKmh) maxSpeedKmh = kmh;
    }
  }

  const startedAt = points[0].ts;
  const endedAt = points[points.length - 1].ts;
  const durationSec = Math.max(1, Math.round((endedAt - startedAt) / 1000));
  const avgSpeedKmh = durationSec > 0 ? (distanceMeters / durationSec) * 3.6 : 0;

  return {
    id: `trip-gpx-${Date.now()}`,
    name,
    startedAt,
    endedAt,
    distanceMeters,
    durationSec,
    avgSpeedKmh: Number(avgSpeedKmh.toFixed(1)),
    maxSpeedKmh: Number(maxSpeedKmh.toFixed(1)),
    points,
    imported: true,
  };
}
