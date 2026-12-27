/**
 * High-performance Hybrid Online + Offline Turn-by-Turn Routing Engine.
 * Optimizations:
 * - Binary Min-Heap priority queue for O((V + E) log V) A* pathfinding
 * - Cached merged adjacency graph (invalidated only when road graphs change)
 * - Fast bounding-box pre-filter during nearest-node snap
 */

import {
  haversineDistance,
  computeBearing,
  turnAngle,
  bearingToCardinal,
  formatDistance,
} from './geo.js';
import {
  getAllRoadGraphs,
  getAllCachedRoutes,
  saveCachedRoute,
  onRoadGraphsChanged,
} from './db.js';

const MODE_SPEED_MPS = {
  driving: 9.5,
  cycling: 4.4,
  walking: 1.35,
};

const OSRM_PROFILE = {
  driving: 'driving',
  cycling: 'bike',
  walking: 'foot',
};

// --- Fast Binary Min-Heap for A* ---
class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(id, priority) {
    const arr = this.items;
    arr.push({ id, priority });
    let i = arr.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (arr[parent].priority <= arr[i].priority) break;
      const tmp = arr[parent];
      arr[parent] = arr[i];
      arr[i] = tmp;
      i = parent;
    }
  }

  pop() {
    const arr = this.items;
    if (arr.length === 0) return null;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const len = arr.length;
      while (true) {
        const left = (i << 1) + 1;
        const right = left + 1;
        let smallest = i;
        if (left < len && arr[left].priority < arr[smallest].priority) smallest = left;
        if (right < len && arr[right].priority < arr[smallest].priority) smallest = right;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

// --- Cached Merged Adjacency Graph ---
let mergedGraphCache = null;

onRoadGraphsChanged(() => {
  mergedGraphCache = null;
});

function getMergedGraph(graphs) {
  if (mergedGraphCache) return mergedGraphCache;

  const nodes = {};
  const nodeEntries = []; // [id, lat, lng] for tight loop nearest-node lookup
  const adj = new Map();

  for (const g of graphs) {
    if (!g.nodes || !g.edges) continue;
    const prefix = `${g.regionId}:`;
    for (const [nid, coord] of Object.entries(g.nodes)) {
      const fullId = prefix + nid;
      const node = { lat: coord[0], lng: coord[1] };
      nodes[fullId] = node;
      nodeEntries.push([fullId, coord[0], coord[1]]);
    }
    for (const e of g.edges) {
      const from = prefix + e.from;
      const to = prefix + e.to;
      let list = adj.get(from);
      if (!list) {
        list = [];
        adj.set(from, list);
      }
      list.push({
        to,
        name: e.name || 'Local Street',
        highway: e.highway || 'residential',
        length: e.length,
      });
    }
  }

  mergedGraphCache = { nodes, nodeEntries, adj };
  return mergedGraphCache;
}

/**
 * Compute a route between origin {lat, lng, name?} and destination {lat, lng, name?}.
 */
export async function computeRoute(origin, destination, mode = 'driving', { offlineMode = false } = {}) {
  const isOffline = offlineMode || !navigator.onLine;

  // 1. Try OSRM when online
  if (!isOffline) {
    try {
      const onlineRoute = await fetchOsrmRoute(origin, destination, mode);
      if (onlineRoute) {
        saveCachedRoute(onlineRoute).catch(() => {});
        return onlineRoute;
      }
    } catch {
      // Fall through cleanly to offline routing
    }
  }

  // 2. Check cached routes in IndexedDB for a close match
  const cachedRoutes = await getAllCachedRoutes();
  for (const cr of cachedRoutes) {
    if (
      cr.mode === mode &&
      haversineDistance(origin, cr.origin) < 150 &&
      haversineDistance(destination, cr.destination) < 150
    ) {
      return { ...cr, source: 'cached-route' };
    }
  }

  // 3. Run binary-heap A* shortest-path search on cached offline road graphs
  const graphs = await getAllRoadGraphs();
  const offlineStreetRoute = runOfflineAStarRouting(origin, destination, mode, graphs);
  if (offlineStreetRoute) {
    return offlineStreetRoute;
  }

  // 4. Fallback: Direct compass bearing route
  return buildDirectOfflineRoute(origin, destination, mode);
}

async function fetchOsrmRoute(origin, destination, mode) {
  const profile = OSRM_PROFILE[mode] || 'driving';
  const url =
    `https://router.project-osrm.org/route/v1/${profile}/` +
    `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${destination.lng.toFixed(6)},${destination.lat.toFixed(6)}` +
    `?overview=full&geometries=geojson&steps=true`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.routes || data.routes.length === 0) return null;

    const r = data.routes[0];
    const coordinates = r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
    const leg = r.legs[0];

    const steps = (leg?.steps || []).map((step, idx) => {
      const m = step.maneuver || {};
      const streetName = step.name || '';
      const modifier = normalizeOsrmModifier(m.type, m.modifier);
      return {
        index: idx,
        type: m.type || 'turn',
        modifier,
        streetName,
        instruction: buildOsrmInstruction(m.type, m.modifier, streetName, idx === 0, destination.name),
        distance: step.distance || 0,
        duration: step.duration || 0,
        location: m.location ? { lat: m.location[1], lng: m.location[0] } : coordinates[0],
      };
    });

    return {
      id: `route-${Date.now()}`,
      mode,
      origin: { lat: origin.lat, lng: origin.lng, name: origin.name || 'Your location' },
      destination: { lat: destination.lat, lng: destination.lng, name: destination.name || 'Destination' },
      distanceMeters: r.distance,
      durationSec: r.duration,
      coordinates,
      steps,
      source: 'osrm-online',
      cachedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeOsrmModifier(type, modifier) {
  if (type === 'arrive') return 'arrive';
  if (type === 'depart') return 'depart';
  if (type === 'roundabout' || type === 'rotary') return 'roundabout';
  if (!modifier) return 'straight';
  if (modifier.includes('uturn')) return 'uturn';
  if (modifier === 'sharp left') return 'sharp-left';
  if (modifier === 'slight left') return 'slight-left';
  if (modifier === 'left') return 'left';
  if (modifier === 'sharp right') return 'sharp-right';
  if (modifier === 'slight right') return 'slight-right';
  if (modifier === 'right') return 'right';
  return 'straight';
}

function buildOsrmInstruction(type, modifier, streetName, isFirst, destName) {
  const onto = streetName ? ` onto ${streetName}` : '';
  const on = streetName ? ` on ${streetName}` : '';

  if (type === 'arrive') {
    return destName ? `Arrive at ${destName}` : 'Arrive at your destination';
  }
  if (type === 'depart' || isFirst) {
    return streetName ? `Head out on ${streetName}` : 'Head toward the route';
  }
  if (type === 'roundabout' || type === 'rotary') {
    return `Enter roundabout and exit${onto}`;
  }
  if (type === 'merge') {
    return `Merge${onto}`;
  }
  if (type === 'new name' || type === 'continue') {
    return streetName ? `Continue onto ${streetName}` : 'Continue straight';
  }

  switch (modifier) {
    case 'left':
      return `Turn left${onto}`;
    case 'right':
      return `Turn right${onto}`;
    case 'slight left':
      return `Keep slight left${onto}`;
    case 'slight right':
      return `Keep slight right${onto}`;
    case 'sharp left':
      return `Make a sharp left${onto}`;
    case 'sharp right':
      return `Make a sharp right${onto}`;
    case 'uturn':
      return `Make a U-turn${on}`;
    default:
      return streetName ? `Continue on ${streetName}` : 'Continue straight';
  }
}

/**
 * O((V + E) log V) client-side A* street router over cached Offline Road Graphs.
 */
function runOfflineAStarRouting(origin, destination, mode, graphs) {
  if (!graphs || graphs.length === 0) return null;

  const { nodes, nodeEntries, adj } = getMergedGraph(graphs);
  const startSnap = findNearestNode(origin, nodeEntries, 1800);
  const endSnap = findNearestNode(destination, nodeEntries, 1800);
  if (!startSnap || !endSnap) return null;

  const highwayWeight = (hw) => {
    if (mode === 'walking') return hw === 'motorway' || hw === 'trunk' ? 1.8 : 1.0;
    if (mode === 'cycling') return hw === 'motorway' ? 2.5 : hw === 'trunk' ? 1.5 : 1.0;
    if (hw === 'motorway' || hw === 'trunk') return 0.85;
    if (hw === 'primary') return 0.92;
    if (hw === 'secondary') return 1.0;
    return 1.15;
  };

  const startId = startSnap.id;
  const endId = endSnap.id;
  const goalCoord = nodes[endId];

  const heap = new MinHeap();
  const closed = new Set();
  const cameFrom = new Map();
  const gScore = new Map([[startId, 0]]);
  heap.push(startId, haversineDistance(nodes[startId], goalCoord));

  let iterations = 0;
  const MAX_ITERATIONS = 40000;

  while (heap.size > 0 && iterations++ < MAX_ITERATIONS) {
    const top = heap.pop();
    const current = top.id;

    if (current === endId) {
      return reconstructOfflineRoute(origin, destination, startId, endId, cameFrom, nodes, mode);
    }

    if (closed.has(current)) continue;
    closed.add(current);

    const neighbors = adj.get(current);
    if (!neighbors) continue;
    const currentG = gScore.get(current);

    for (let i = 0; i < neighbors.length; i++) {
      const edge = neighbors[i];
      if (closed.has(edge.to)) continue;

      const tentativeG = currentG + edge.length * highwayWeight(edge.highway);
      const prevG = gScore.get(edge.to);
      if (prevG === undefined || tentativeG < prevG) {
        cameFrom.set(edge.to, { from: current, edge });
        gScore.set(edge.to, tentativeG);
        heap.push(edge.to, tentativeG + haversineDistance(nodes[edge.to], goalCoord));
      }
    }
  }

  return null;
}

function findNearestNode(point, nodeEntries, maxMeters) {
  let bestId = null;
  let bestDist = maxMeters;
  // Coarse degree pre-filter (~0.02 deg ≈ 2.2 km) avoids trig on faraway nodes
  const latMin = point.lat - 0.022;
  const latMax = point.lat + 0.022;
  const lngMin = point.lng - 0.022;
  const lngMax = point.lng + 0.022;

  for (let i = 0; i < nodeEntries.length; i++) {
    const entry = nodeEntries[i];
    const lat = entry[1];
    const lng = entry[2];
    if (lat < latMin || lat > latMax || lng < lngMin || lng > lngMax) continue;
    const d = haversineDistance(point, { lat, lng });
    if (d < bestDist) {
      bestDist = d;
      bestId = entry[0];
    }
  }
  return bestId ? { id: bestId, dist: bestDist } : null;
}

function reconstructOfflineRoute(origin, destination, startId, endId, cameFrom, nodes, mode) {
  const edgeChain = [];
  let curr = endId;
  while (curr !== startId) {
    const link = cameFrom.get(curr);
    if (!link) break;
    edgeChain.unshift({
      fromCoord: nodes[link.from],
      toCoord: nodes[curr],
      name: link.edge.name,
      length: link.edge.length,
    });
    curr = link.from;
  }

  const coordinates = [{ lat: origin.lat, lng: origin.lng }];
  if (edgeChain.length > 0) {
    if (haversineDistance(origin, edgeChain[0].fromCoord) > 15) {
      coordinates.push(edgeChain[0].fromCoord);
    }
    for (const seg of edgeChain) {
      coordinates.push(seg.toCoord);
    }
  } else {
    coordinates.push(nodes[startId]);
  }
  if (haversineDistance(coordinates[coordinates.length - 1], destination) > 15) {
    coordinates.push({ lat: destination.lat, lng: destination.lng });
  }

  let totalDist = 0;
  for (let i = 1; i < coordinates.length; i++) {
    totalDist += haversineDistance(coordinates[i - 1], coordinates[i]);
  }
  const speed = MODE_SPEED_MPS[mode] || MODE_SPEED_MPS.driving;
  const totalDur = Math.max(30, totalDist / speed);

  const steps = [];
  if (edgeChain.length === 0) {
    const brg = computeBearing(origin, destination);
    steps.push({
      index: 0,
      type: 'depart',
      modifier: 'depart',
      streetName: '',
      instruction: `Head ${bearingToCardinal(brg)} toward ${destination.name || 'destination'}`,
      distance: totalDist,
      duration: totalDur,
      location: { lat: origin.lat, lng: origin.lng },
    });
  } else {
    const grouped = [];
    for (const seg of edgeChain) {
      const segBearing = computeBearing(seg.fromCoord, seg.toCoord);
      const last = grouped[grouped.length - 1];
      if (last && last.name === seg.name && Math.abs(turnAngle(last.endBearing, segBearing)) < 45) {
        last.length += seg.length;
        last.endCoord = seg.toCoord;
        last.endBearing = segBearing;
      } else {
        grouped.push({
          name: seg.name,
          length: seg.length,
          startCoord: seg.fromCoord,
          endCoord: seg.toCoord,
          startBearing: segBearing,
          endBearing: segBearing,
        });
      }
    }

    for (let i = 0; i < grouped.length; i++) {
      const g = grouped[i];
      if (i === 0) {
        const dir = bearingToCardinal(g.startBearing);
        steps.push({
          index: steps.length,
          type: 'depart',
          modifier: 'depart',
          streetName: g.name,
          instruction: `Head ${dir} on ${g.name}`,
          distance: g.length,
          duration: g.length / speed,
          location: g.startCoord,
        });
      } else {
        const prev = grouped[i - 1];
        const angle = turnAngle(prev.endBearing, g.startBearing);
        const { modifier, phrase } = classifyTurn(angle, g.name);
        steps.push({
          index: steps.length,
          type: 'turn',
          modifier,
          streetName: g.name,
          instruction: phrase,
          distance: g.length,
          duration: g.length / speed,
          location: g.startCoord,
        });
      }
    }
  }

  steps.push({
    index: steps.length,
    type: 'arrive',
    modifier: 'arrive',
    streetName: destination.name || '',
    instruction: destination.name ? `Arrive at ${destination.name}` : 'Arrive at your destination',
    distance: 0,
    duration: 0,
    location: { lat: destination.lat, lng: destination.lng },
  });

  return {
    id: `offline-astar-${Date.now()}`,
    mode,
    origin: { lat: origin.lat, lng: origin.lng, name: origin.name || 'Your location' },
    destination: { lat: destination.lat, lng: destination.lng, name: destination.name || 'Destination' },
    distanceMeters: totalDist,
    durationSec: totalDur,
    coordinates,
    steps,
    source: 'offline-astar',
    cachedAt: Date.now(),
  };
}

function classifyTurn(angle, streetName) {
  const onto = streetName ? ` onto ${streetName}` : '';
  if (angle >= 145 || angle <= -145) {
    return { modifier: 'uturn', phrase: `Make a U-turn${onto}` };
  }
  if (angle >= 115) {
    return { modifier: 'sharp-right', phrase: `Make a sharp right${onto}` };
  }
  if (angle >= 35) {
    return { modifier: 'right', phrase: `Turn right${onto}` };
  }
  if (angle >= 15) {
    return { modifier: 'slight-right', phrase: `Keep slight right${onto}` };
  }
  if (angle <= -115) {
    return { modifier: 'sharp-left', phrase: `Make a sharp left${onto}` };
  }
  if (angle <= -35) {
    return { modifier: 'left', phrase: `Turn left${onto}` };
  }
  if (angle <= -15) {
    return { modifier: 'slight-left', phrase: `Keep slight left${onto}` };
  }
  return { modifier: 'straight', phrase: `Continue onto ${streetName || 'the road'}` };
}

function buildDirectOfflineRoute(origin, destination, mode) {
  const dist = haversineDistance(origin, destination);
  const speed = MODE_SPEED_MPS[mode] || MODE_SPEED_MPS.driving;
  const dur = Math.max(20, dist / speed);
  const brg = computeBearing(origin, destination);
  const cardinal = bearingToCardinal(brg);

  return {
    id: `offline-direct-${Date.now()}`,
    mode,
    origin: { lat: origin.lat, lng: origin.lng, name: origin.name || 'Your location' },
    destination: { lat: destination.lat, lng: destination.lng, name: destination.name || 'Destination' },
    distanceMeters: dist,
    durationSec: dur,
    coordinates: [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ],
    steps: [
      {
        index: 0,
        type: 'depart',
        modifier: 'depart',
        streetName: `${Math.round(brg)}° ${cardinal}`,
        instruction: `Follow direct bearing ${cardinal} (${Math.round(brg)}°) for ${formatDistance(dist)}`,
        distance: dist,
        duration: dur,
        location: { lat: origin.lat, lng: origin.lng },
      },
      {
        index: 1,
        type: 'arrive',
        modifier: 'arrive',
        streetName: destination.name || '',
        instruction: destination.name ? `Arrive at ${destination.name}` : 'Arrive at destination',
        distance: 0,
        duration: 0,
        location: { lat: destination.lat, lng: destination.lng },
      },
    ],
    source: 'offline-direct',
    cachedAt: Date.now(),
  };
}
