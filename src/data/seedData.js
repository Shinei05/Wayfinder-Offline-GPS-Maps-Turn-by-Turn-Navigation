/**
 * Built-in offline starter pack for Metro Manila (Makati CBD & Bonifacio Global City).
 * Pre-populates IndexedDB on first run so offline search, saved pins, and
 * offline turn-by-turn A* street routing work immediately with zero network.
 */

import { haversineDistance } from '../core/geo.js';
import { getAllPlaces, savePlacesBatch, getAllRoadGraphs, saveRoadGraph, getSetting, setSetting } from '../core/db.js';

export const DEFAULT_CENTER = { lat: 14.5547, lng: 121.0244, zoom: 15 };

export const BUILTIN_PLACES = [
  {
    id: 'poi-ayala-triangle',
    name: 'Ayala Triangle Gardens',
    address: 'Paseo de Roxas cor. Makati Ave, Makati',
    category: 'landmark',
    lat: 14.5569,
    lng: 121.0233,
    notes: 'Central urban park & dining pavilion in Makati CBD.',
    isSaved: true,
    isBuiltIn: true,
    createdAt: 1735000000000,
  },
  {
    id: 'poi-greenbelt-5',
    name: 'Greenbelt 5',
    address: 'Legaspi St, Legazpi Village, Makati',
    category: 'food',
    lat: 14.5522,
    lng: 121.0207,
    notes: 'Open-air mall, dining, and chapel courtyard.',
    isSaved: true,
    isBuiltIn: true,
    createdAt: 1735000001000,
  },
  {
    id: 'poi-glorietta',
    name: 'Glorietta 4',
    address: 'Ayala Center, Makati',
    category: 'food',
    lat: 14.5515,
    lng: 121.0254,
    notes: 'Shopping, cafes, and Ayala Center hub.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000002000,
  },
  {
    id: 'poi-bgc-high-street',
    name: 'Bonifacio High Street',
    address: '5th Ave to 11th Ave, BGC, Taguig',
    category: 'landmark',
    lat: 14.5506,
    lng: 121.0504,
    notes: 'Pedestrian promenade with parks, cafes, and shops.',
    isSaved: true,
    isBuiltIn: true,
    createdAt: 1735000003000,
  },
  {
    id: 'poi-makati-med',
    name: 'Makati Medical Center',
    address: '2 Amorsolo St, Legazpi Village, Makati',
    category: 'hospital',
    lat: 14.5591,
    lng: 121.0145,
    notes: '24/7 Emergency & Tertiary Hospital.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000004000,
  },
  {
    id: 'poi-st-lukes-bgc',
    name: "St. Luke's Medical Center BGC",
    address: '32nd St & 5th Ave, BGC, Taguig',
    category: 'hospital',
    lat: 14.5553,
    lng: 121.0484,
    notes: '24/7 Hospital & Emergency Care.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000005000,
  },
  {
    id: 'poi-mrt-ayala',
    name: 'MRT-3 Ayala Station',
    address: 'EDSA cor. Ayala Ave, Makati',
    category: 'transit',
    lat: 14.5492,
    lng: 121.0279,
    notes: 'MRT-3 rail station & One Ayala bus terminal.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000006000,
  },
  {
    id: 'poi-one-ayala',
    name: 'One Ayala Transit Terminal',
    address: 'Ayala Ave cor. EDSA, Makati',
    category: 'transit',
    lat: 14.5503,
    lng: 121.0282,
    notes: 'P2P buses, UV Express, and BGC Bus stop.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000007000,
  },
  {
    id: 'poi-mrt-buendia',
    name: 'MRT-3 Buendia Station',
    address: 'EDSA cor. Gil Puyat Ave, Makati',
    category: 'transit',
    lat: 14.5544,
    lng: 121.0341,
    notes: 'MRT-3 station along EDSA.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000008000,
  },
  {
    id: 'poi-shell-mckinley',
    name: 'Shell Gas Station — McKinley Rd',
    address: 'McKinley Rd cor. EDSA, Forbes Park, Makati',
    category: 'gas',
    lat: 14.5474,
    lng: 121.0315,
    notes: '24-hour fuel, convenience store, and air/water.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000009000,
  },
  {
    id: 'poi-petron-makati-ave',
    name: 'Petron Gas Station — Makati Ave',
    address: 'Makati Ave cor. Gil Puyat Ave, Makati',
    category: 'gas',
    lat: 14.5612,
    lng: 121.0288,
    notes: 'Fuel station and coffee stop.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000010000,
  },
  {
    id: 'poi-shell-bgc-32nd',
    name: 'Shell Gas Station — 32nd St BGC',
    address: '32nd St cor. 9th Ave, BGC, Taguig',
    category: 'gas',
    lat: 14.5528,
    lng: 121.0518,
    notes: 'Fuel & Select convenience store.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000011000,
  },
  {
    id: 'poi-rockwell',
    name: 'Power Plant Mall (Rockwell)',
    address: 'Rockwell Dr, Poblacion, Makati',
    category: 'food',
    lat: 14.5646,
    lng: 121.0365,
    notes: 'Dining, groceries, and cinemas.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000012000,
  },
  {
    id: 'poi-poblacion',
    name: 'Poblacion Food & Cafe District',
    address: 'P. Burgos & Don Pedro St, Poblacion, Makati',
    category: 'food',
    lat: 14.5653,
    lng: 121.0309,
    notes: 'Independent cafes, bistros, and night spots.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000013000,
  },
  {
    id: 'poi-salcedo-park',
    name: 'Jaime C. Velasquez Park (Salcedo)',
    address: 'Tordesillas St, Salcedo Village, Makati',
    category: 'landmark',
    lat: 14.5604,
    lng: 121.0226,
    notes: 'Home of the Salcedo Saturday Market.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000014000,
  },
  {
    id: 'poi-legazpi-park',
    name: 'Washington SyCip Park',
    address: 'Legaspi St, Legazpi Village, Makati',
    category: 'landmark',
    lat: 14.5541,
    lng: 121.0176,
    notes: 'Shaded gazebo park with koi pond and walking loop.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000015000,
  },
  {
    id: 'poi-burgos-circle',
    name: 'Burgos Circle',
    address: 'Forbestown Rd, BGC, Taguig',
    category: 'food',
    lat: 14.5529,
    lng: 121.0446,
    notes: 'Roundabout dining plaza in West BGC.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000016000,
  },
  {
    id: 'poi-sm-aura',
    name: 'SM Aura Premier',
    address: '26th St cor. McKinley Pkwy, BGC, Taguig',
    category: 'food',
    lat: 14.5467,
    lng: 121.0545,
    notes: 'SkyPark, dining, and retail mall.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000017000,
  },
  {
    id: 'poi-uptown-bgc',
    name: 'Uptown Mall BGC',
    address: '9th Ave cor. 36th St, BGC, Taguig',
    category: 'food',
    lat: 14.5565,
    lng: 121.0541,
    notes: 'Modern mall, fountain plaza, and dining.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000018000,
  },
  {
    id: 'poi-parking-dela-rosa',
    name: 'Dela Rosa Carpark 1',
    address: 'Dela Rosa St, Legazpi Village, Makati',
    category: 'parking',
    lat: 14.5562,
    lng: 121.0191,
    notes: 'Multi-level public parking with elevated walkway.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000019000,
  },
  {
    id: 'poi-parking-high-street',
    name: 'One Parkade Parking BGC',
    address: '7th Ave cor. 28th St, BGC, Taguig',
    category: 'parking',
    lat: 14.5493,
    lng: 121.0488,
    notes: 'Central BGC multi-level public parking.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000020000,
  },
  {
    id: 'poi-circuit-makati',
    name: 'Ayala Malls Circuit',
    address: 'Hippodromo St, Carmona, Makati',
    category: 'landmark',
    lat: 14.5724,
    lng: 121.0185,
    notes: 'Riverside lifestyle complex, theater, and skate park.',
    isSaved: false,
    isBuiltIn: true,
    createdAt: 1735000021000,
  },
];

/**
 * Connected street intersection graph covering Makati CBD, Rockwell, and BGC.
 * Allows true street-following A* turn-by-turn routing completely offline!
 */
const GRAPH_NODES = {
  // Ayala Avenue corridor
  n_ayala_gil: [14.5618, 121.0156],
  n_ayala_amorsolo: [14.5594, 121.0179],
  n_ayala_paseo: [14.5563, 121.0218],
  n_ayala_makati: [14.5542, 121.0245],
  n_ayala_glorietta: [14.5521, 121.0264],
  n_ayala_edsa: [14.5498, 121.0282],

  // Legazpi Village & Greenbelt
  n_makati_med: [14.5591, 121.0145],
  n_dela_rosa_amorsolo: [14.5571, 121.0167],
  n_dela_rosa_legaspi: [14.5554, 121.0191],
  n_sycip_park: [14.5541, 121.0176],
  n_greenbelt_nw: [14.5535, 121.0203],
  n_greenbelt_s: [14.5515, 121.0216],
  n_pasay_rd_makati: [14.5504, 121.0241],
  n_pasay_rd_edsa: [14.5479, 121.0268],

  // Salcedo Village & Gil Puyat (Buendia)
  n_gil_chino: [14.5597, 121.0128],
  n_gil_tordesillas: [14.5625, 121.0215],
  n_salcedo_park: [14.5604, 121.0226],
  n_paseo_sedeno: [14.5588, 121.0242],
  n_gil_makati: [14.5612, 121.0288],
  n_gil_kalayaan: [14.5579, 121.0315],
  n_gil_edsa: [14.5545, 121.0341],

  // Makati Ave / Poblacion / Rockwell
  n_makati_paseo: [14.5575, 121.0261],
  n_makati_kalayaan: [14.5637, 121.0303],
  n_poblacion_core: [14.5653, 121.0309],
  n_rockwell_w: [14.5648, 121.0342],
  n_rockwell_mall: [14.5646, 121.0365],
  n_estrella_edsa: [14.5622, 121.0405],
  n_kalayaan_bridge_w: [14.5606, 121.0378],

  // EDSA & McKinley Corridor
  n_edsa_mckinley: [14.5474, 121.0315],
  n_mckinley_forbes: [14.5482, 121.0385],
  n_mckinley_5th: [14.5479, 121.0454],

  // BGC Grid (West to East, North to South)
  n_kalayaan_32nd: [14.5582, 121.0456],
  n_32nd_5th: [14.5553, 121.0478],
  n_32nd_7th: [14.5542, 121.0501],
  n_32nd_9th: [14.5528, 121.0518],
  n_32nd_11th: [14.5514, 121.0542],

  n_burgos_circle: [14.5529, 121.0446],
  n_highst_5th: [14.5515, 121.0468],
  n_highst_7th: [14.5506, 121.0496],
  n_highst_9th: [14.5499, 121.0517],
  n_highst_11th: [14.5491, 121.0539],

  n_26th_5th: [14.5486, 121.0475],
  n_26th_7th: [14.5481, 121.0496],
  n_26th_9th: [14.5474, 121.0522],
  n_sm_aura: [14.5467, 121.0545],

  n_uptown_36th: [14.5565, 121.0541],
  n_uptown_kalayaan: [14.5594, 121.0524],

  // North to Circuit Makati
  n_chino_jp_rizal: [14.5688, 121.0168],
  n_circuit_makati: [14.5724, 121.0185],
};

// [from, to, streetName, highwayType]
const GRAPH_RAW_EDGES = [
  // Ayala Ave
  ['n_ayala_gil', 'n_ayala_amorsolo', 'Ayala Ave', 'primary'],
  ['n_ayala_amorsolo', 'n_ayala_paseo', 'Ayala Ave', 'primary'],
  ['n_ayala_paseo', 'n_ayala_makati', 'Ayala Ave', 'primary'],
  ['n_ayala_makati', 'n_ayala_glorietta', 'Ayala Ave', 'primary'],
  ['n_ayala_glorietta', 'n_ayala_edsa', 'Ayala Ave', 'primary'],

  // Legazpi Village & Greenbelt
  ['n_gil_chino', 'n_makati_med', 'Amorsolo St', 'secondary'],
  ['n_makati_med', 'n_ayala_amorsolo', 'Dela Rosa St', 'secondary'],
  ['n_makati_med', 'n_dela_rosa_amorsolo', 'Amorsolo St', 'secondary'],
  ['n_dela_rosa_amorsolo', 'n_dela_rosa_legaspi', 'Dela Rosa St', 'secondary'],
  ['n_dela_rosa_amorsolo', 'n_sycip_park', 'Amorsolo St', 'residential'],
  ['n_dela_rosa_legaspi', 'n_ayala_paseo', 'Paseo de Roxas', 'primary'],
  ['n_dela_rosa_legaspi', 'n_sycip_park', 'Legaspi St', 'residential'],
  ['n_dela_rosa_legaspi', 'n_greenbelt_nw', 'Legaspi St', 'secondary'],
  ['n_sycip_park', 'n_greenbelt_nw', 'Rada St', 'residential'],
  ['n_greenbelt_nw', 'n_ayala_paseo', 'Paseo de Roxas', 'primary'],
  ['n_greenbelt_nw', 'n_greenbelt_s', 'Legaspi St', 'secondary'],
  ['n_greenbelt_s', 'n_pasay_rd_makati', 'Arnaiz Ave', 'primary'],
  ['n_pasay_rd_makati', 'n_ayala_makati', 'Makati Ave', 'primary'],
  ['n_pasay_rd_makati', 'n_ayala_glorietta', 'East Dr', 'secondary'],
  ['n_pasay_rd_makati', 'n_pasay_rd_edsa', 'Arnaiz Ave', 'primary'],
  ['n_pasay_rd_edsa', 'n_ayala_edsa', 'EDSA', 'trunk'],

  // Gil Puyat (Buendia) & Salcedo
  ['n_gil_chino', 'n_ayala_gil', 'Sen. Gil Puyat Ave', 'primary'],
  ['n_ayala_gil', 'n_gil_tordesillas', 'Sen. Gil Puyat Ave', 'primary'],
  ['n_gil_tordesillas', 'n_salcedo_park', 'Tordesillas St', 'residential'],
  ['n_salcedo_park', 'n_ayala_paseo', 'Valero St', 'secondary'],
  ['n_salcedo_park', 'n_paseo_sedeno', 'Sedeno St', 'residential'],
  ['n_paseo_sedeno', 'n_ayala_paseo', 'Paseo de Roxas', 'primary'],
  ['n_paseo_sedeno', 'n_makati_paseo', 'Paseo de Roxas', 'primary'],
  ['n_gil_tordesillas', 'n_gil_makati', 'Sen. Gil Puyat Ave', 'primary'],
  ['n_gil_makati', 'n_gil_kalayaan', 'Sen. Gil Puyat Ave', 'primary'],
  ['n_gil_kalayaan', 'n_gil_edsa', 'Sen. Gil Puyat Ave', 'primary'],

  // Makati Ave / Poblacion / Rockwell
  ['n_ayala_makati', 'n_makati_paseo', 'Makati Ave', 'primary'],
  ['n_makati_paseo', 'n_gil_makati', 'Makati Ave', 'primary'],
  ['n_makati_paseo', 'n_gil_kalayaan', 'Paseo de Roxas', 'secondary'],
  ['n_gil_makati', 'n_makati_kalayaan', 'Makati Ave', 'primary'],
  ['n_makati_kalayaan', 'n_poblacion_core', 'Makati Ave', 'secondary'],
  ['n_makati_kalayaan', 'n_rockwell_w', 'Kalayaan Ave', 'primary'],
  ['n_poblacion_core', 'n_rockwell_w', 'J.P. Rizal Ave', 'secondary'],
  ['n_rockwell_w', 'n_rockwell_mall', 'Rockwell Dr', 'secondary'],
  ['n_rockwell_mall', 'n_estrella_edsa', 'Estrella St', 'secondary'],
  ['n_rockwell_mall', 'n_kalayaan_bridge_w', 'Rockwell Dr', 'secondary'],
  ['n_gil_kalayaan', 'n_kalayaan_bridge_w', 'Kalayaan Ave', 'primary'],
  ['n_kalayaan_bridge_w', 'n_estrella_edsa', 'Kalayaan Ave', 'primary'],
  ['n_kalayaan_bridge_w', 'n_kalayaan_32nd', 'Kalayaan Flyover', 'primary'],

  // EDSA Trunk
  ['n_edsa_mckinley', 'n_ayala_edsa', 'EDSA', 'trunk'],
  ['n_ayala_edsa', 'n_gil_edsa', 'EDSA', 'trunk'],
  ['n_gil_edsa', 'n_estrella_edsa', 'EDSA', 'trunk'],
  ['n_gil_edsa', 'n_kalayaan_32nd', 'Kalayaan Ave', 'primary'],

  // McKinley Road -> BGC
  ['n_edsa_mckinley', 'n_mckinley_forbes', 'McKinley Rd', 'primary'],
  ['n_mckinley_forbes', 'n_mckinley_5th', 'McKinley Rd', 'primary'],
  ['n_mckinley_5th', 'n_26th_5th', '5th Ave', 'primary'],
  ['n_mckinley_5th', 'n_burgos_circle', 'Forbestown Rd', 'secondary'],
  ['n_mckinley_5th', 'n_sm_aura', 'McKinley Pkwy', 'primary'],

  // BGC Grid
  ['n_kalayaan_32nd', 'n_32nd_5th', '32nd St', 'primary'],
  ['n_kalayaan_32nd', 'n_burgos_circle', 'Rizal Dr', 'secondary'],
  ['n_kalayaan_32nd', 'n_uptown_kalayaan', 'Kalayaan Ave', 'primary'],

  ['n_32nd_5th', 'n_32nd_7th', '32nd St', 'primary'],
  ['n_32nd_7th', 'n_32nd_9th', '32nd St', 'primary'],
  ['n_32nd_9th', 'n_32nd_11th', '32nd St', 'primary'],

  ['n_32nd_5th', 'n_burgos_circle', '2nd Ave', 'secondary'],
  ['n_32nd_5th', 'n_highst_5th', '5th Ave', 'primary'],
  ['n_32nd_7th', 'n_highst_7th', '7th Ave', 'secondary'],
  ['n_32nd_9th', 'n_highst_9th', '9th Ave', 'secondary'],
  ['n_32nd_11th', 'n_highst_11th', '11th Ave', 'primary'],

  ['n_burgos_circle', 'n_highst_5th', 'Bonifacio High St', 'secondary'],
  ['n_highst_5th', 'n_highst_7th', 'Bonifacio High St', 'secondary'],
  ['n_highst_7th', 'n_highst_9th', 'Bonifacio High St', 'secondary'],
  ['n_highst_9th', 'n_highst_11th', 'Bonifacio High St', 'secondary'],

  ['n_highst_5th', 'n_26th_5th', '5th Ave', 'primary'],
  ['n_highst_7th', 'n_26th_7th', '7th Ave', 'secondary'],
  ['n_highst_9th', 'n_26th_9th', '9th Ave', 'secondary'],
  ['n_highst_11th', 'n_sm_aura', '11th Ave', 'primary'],

  ['n_26th_5th', 'n_26th_7th', '26th St', 'primary'],
  ['n_26th_7th', 'n_26th_9th', '26th St', 'primary'],
  ['n_26th_9th', 'n_sm_aura', '26th St', 'primary'],

  // Uptown BGC
  ['n_32nd_9th', 'n_uptown_36th', '9th Ave', 'secondary'],
  ['n_32nd_11th', 'n_uptown_36th', '11th Ave', 'primary'],
  ['n_uptown_36th', 'n_uptown_kalayaan', '36th St', 'secondary'],

  // Circuit Makati link
  ['n_gil_chino', 'n_chino_jp_rizal', 'Chino Roces Ave', 'primary'],
  ['n_chino_jp_rizal', 'n_circuit_makati', 'Hippodromo St', 'secondary'],
  ['n_chino_jp_rizal', 'n_poblacion_core', 'J.P. Rizal Ave', 'primary'],
];

export function buildBuiltinRoadGraph() {
  const edges = [];
  for (const [from, to, name, highway] of GRAPH_RAW_EDGES) {
    const a = GRAPH_NODES[from];
    const b = GRAPH_NODES[to];
    if (!a || !b) continue;
    const length = haversineDistance({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] });
    edges.push({ from, to, name, highway, length });
    edges.push({ from: to, to: from, name, highway, length });
  }

  return {
    regionId: 'builtin-makati-bgc',
    name: 'Makati CBD & BGC (Built-in)',
    bounds: { north: 14.576, south: 14.542, east: 121.059, west: 121.010 },
    nodes: GRAPH_NODES,
    edges,
    isBuiltIn: true,
    updatedAt: Date.now(),
  };
}

/**
 * Seed IndexedDB once on first startup with the built-in offline POIs & road graph.
 */
export async function ensureSeedData() {
  const seeded = await getSetting('seeded_v1', false);
  const existingPlaces = await getAllPlaces();
  const existingGraphs = await getAllRoadGraphs();

  if (!seeded || existingPlaces.length === 0) {
    await savePlacesBatch(BUILTIN_PLACES);
  }
  if (!seeded || !existingGraphs.some((g) => g.regionId === 'builtin-makati-bgc')) {
    await saveRoadGraph(buildBuiltinRoadGraph());
  }
  if (!seeded) {
    await setSetting('seeded_v1', true);
  }
}
