import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';

import { DEFAULT_CENTER, ensureSeedData } from './data/seedData.js';
import {
  getAllPlaces,
  savePlace,
  deletePlace,
  getAllRegions,
  deleteRegion,
  getAllTrips,
  saveTrip,
  deleteTrip,
  getAllRoadGraphs,
  getTileStats,
  clearAutoCachedTiles,
  getSetting,
  setSetting,
} from './core/db.js';
import {
  haversineDistance,
  bearingToShortCardinal,
  formatDistance,
  formatDuration,
  formatStopwatch,
  formatETA,
  formatBytes,
  formatCoords,
  countTilesInBounds,
} from './core/geo.js';
import {
  OfflineTileLayer,
  downloadOfflineRegion,
  clearMemoryTileCache,
} from './core/offlineTiles.js';
import { computeRoute } from './core/routing.js';
import { GPSEngine } from './core/gps.js';
import { downloadTripGPX, parseGPX } from './core/gpx.js';
import { searchPlaces, cacheSearchResult } from './core/search.js';
import { CATEGORY_META, categoryBadgeSvg, maneuverIconSvg } from './ui/icons.js';

// ============================================================================
// Application State
// ============================================================================

const state = {
  offlineMode: false,
  followGps: true,
  activeCategory: null,
  selectedPlace: null,
  savedDrawerFilter: 'saved',

  // Route & Navigation
  routeMode: 'driving',
  routeOrigin: null,
  routeDest: null,
  activeRoute: null,
  navigating: false,
  navStepIndex: 0,
  navStepRemDist: [], // Precomputed O(1) remaining distance per step
  voiceEnabled: true,
  lastSpokenStep: -1,

  // Trip Recording
  recording: {
    active: false,
    paused: false,
    startedAt: 0,
    elapsedSec: 0,
    distanceMeters: 0,
    maxSpeedKmh: 0,
    points: [],
    timerId: null,
  },
  viewedTripId: null,

  // Offline Area Downloader
  selectingDownloadArea: false,
  downloadAbortController: null,
  cachedFallbackSeen: false,
  offlineRoadsVisible: false,
};

// ============================================================================
// DOM References
// ============================================================================

const $ = (id) => document.getElementById(id);

const els = {
  topSearchCluster: $('top-search-cluster'),
  searchInput: $('search-input'),
  btnClearSearch: $('btn-clear-search'),
  searchResults: $('search-results'),
  btnOpenMenu: $('btn-open-menu'),
  btnOpenDirections: $('btn-open-directions'),
  categoryChips: $('category-chips'),

  statusCluster: $('status-cluster'),
  btnToggleOffline: $('btn-toggle-offline'),
  offlineStatusText: $('offline-status-text'),
  btnQuickOfflineMaps: $('btn-quick-offline-maps'),
  cachedTilesBadge: $('cached-tiles-badge'),

  recordingHud: $('recording-hud'),
  recStateLabel: $('rec-state-label'),
  recDuration: $('rec-duration'),
  recDistance: $('rec-distance'),
  recSpeed: $('rec-speed'),
  btnRecPause: $('btn-rec-pause'),
  btnRecStop: $('btn-rec-stop'),

  gpsTelemetry: $('gps-telemetry'),
  hudSpeed: $('hud-speed'),
  hudGpsDot: $('hud-gps-dot'),
  hudGpsLabel: $('hud-gps-label'),
  hudCoords: $('hud-coords'),
  btnSimGps: $('btn-sim-gps'),
  btnSimGpsLabel: $('btn-sim-gps-label'),
  btnToggleRecord: $('btn-toggle-record'),
  btnZoomIn: $('btn-zoom-in'),
  btnZoomOut: $('btn-zoom-out'),
  btnRecenter: $('btn-recenter'),

  placeCard: $('place-card'),
  placeCardCategory: $('place-card-category'),
  placeCardDistance: $('place-card-distance'),
  placeCardName: $('place-card-name'),
  placeCardAddress: $('place-card-address'),
  placeCardNotes: $('place-card-notes'),
  btnClosePlace: $('btn-close-place'),
  btnPlaceDirections: $('btn-place-directions'),
  btnPlaceSave: $('btn-place-save'),
  btnPlaceSaveLabel: $('btn-place-save-label'),
  btnPlaceCopy: $('btn-place-copy'),
  placeSaveForm: $('place-save-form'),
  inputPinName: $('input-pin-name'),
  inputPinCategory: $('input-pin-category'),
  inputPinNotes: $('input-pin-notes'),
  btnConfirmSavePin: $('btn-confirm-save-pin'),
  btnCancelSavePin: $('btn-cancel-save-pin'),

  directionsPanel: $('directions-panel'),
  btnCloseDirections: $('btn-close-directions'),
  routeOriginInput: $('route-origin-input'),
  routeDestInput: $('route-dest-input'),
  btnSwapRoute: $('btn-swap-route'),
  routeAutocomplete: $('route-autocomplete'),
  routeSummaryCard: $('route-summary-card'),
  routeDuration: $('route-duration'),
  routeDistance: $('route-distance'),
  routeEtaLine: $('route-eta-line'),
  routeSourceBadge: $('route-source-badge'),
  routeStepsList: $('route-steps-list'),
  routeEmptyHint: $('route-empty-hint'),
  btnStartNav: $('btn-start-nav'),
  btnStartNavSim: $('btn-start-nav-sim'),

  navBanner: $('nav-banner'),
  navManeuverIcon: $('nav-maneuver-icon'),
  navStepDistance: $('nav-step-distance'),
  navStepInstruction: $('nav-step-instruction'),
  navThenBar: $('nav-then-bar'),
  navNextInstruction: $('nav-next-instruction'),
  btnNavVoice: $('btn-nav-voice'),
  navBottomSheet: $('nav-bottom-sheet'),
  navRemDuration: $('nav-rem-duration'),
  navRemDistance: $('nav-rem-distance'),
  navRemEta: $('nav-rem-eta'),
  btnNavSimToggle: $('btn-nav-sim-toggle'),
  btnExitNav: $('btn-exit-nav'),

  drawerBackdrop: $('drawer-backdrop'),
  mainDrawer: $('main-drawer'),
  btnCloseDrawer: $('btn-close-drawer'),
  panelOffline: $('panel-offline'),
  panelSaved: $('panel-saved'),
  panelTrips: $('panel-trips'),
  storageUsageText: $('storage-usage-text'),
  storageBarFill: $('storage-bar-fill'),
  storageRoadsText: $('storage-roads-text'),
  btnClearAutocache: $('btn-clear-autocache'),
  btnSelectOfflineArea: $('btn-select-offline-area'),
  regionsList: $('regions-list'),
  savedPlacesList: $('saved-places-list'),
  btnDrawerRecord: $('btn-drawer-record'),
  inputImportGpx: $('input-import-gpx'),
  tripsList: $('trips-list'),

  regionSelectorOverlay: $('region-selector-overlay'),
  regionSelectorFrame: $('region-selector-frame'),
  downloadSheet: $('download-sheet'),
  btnCancelAreaSelect: $('btn-cancel-area-select'),
  inputRegionName: $('input-region-name'),
  selectRegionDetail: $('select-region-detail'),
  checkIncludeRoads: $('check-include-roads'),
  downloadEstimateText: $('download-estimate-text'),
  downloadEstimateSize: $('download-estimate-size'),
  downloadProgressWrap: $('download-progress-wrap'),
  downloadProgressFill: $('download-progress-fill'),
  downloadProgressLabel: $('download-progress-label'),
  btnStartDownload: $('btn-start-download'),
  btnAbortDownload: $('btn-abort-download'),

  btnGpsBannerPill: $('btn-gps-banner-pill'),
  gpsBannerPillText: $('gps-banner-pill-text'),
  locationPromptBackdrop: $('location-prompt-backdrop'),
  locPromptTitle: $('loc-prompt-title'),
  locPromptDesc: $('loc-prompt-desc'),
  locPromptHint: $('loc-prompt-hint'),
  btnAllowLocation: $('btn-allow-location'),
  btnDismissLocation: $('btn-dismiss-location'),

  toast: $('toast'),
};

// ============================================================================
// Map, Shared Canvas Renderer & Cached DOM/Animation Handles
// ============================================================================

let map;
let vectorRenderer;
let tileLayer;
let offlineRoadLayer;
let poiLayer;
let droppedPinLayer;
let routeLayer;
let tripLayer;
let liveRecordingLine = null;
let regionBoundsLayer;
let gpsMarker = null;
let gpsConeEl = null;
let gpsAccuracyCircle = null;
let lastAccuracyRadius = -1;
let lastConeDeg = -999;
let gpsEngine;

// Throttled & diffed HUD state to eliminate per-frame DOM layout thrashing
let lastHudDomUpdate = 0;
let lastNavDomUpdate = 0;
let lastHudSpeedStr = '';
let lastHudCoordsStr = '';
let lastNavStepRendered = -1;
let lastNavStepDistStr = '';
let lastNavRemDurStr = '';
let lastNavRemDistStr = '';
let lastNavRemEtaStr = '';
let viewportSaveTimer = null;
let toastTimer = null;

function showToast(msg, durationMs = 2600) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, durationMs);
}

function getCurrentLocationPoint() {
  if (gpsEngine?.lastFix) {
    return { lat: gpsEngine.lastFix.lat, lng: gpsEngine.lastFix.lng };
  }
  const c = map.getCenter();
  return { lat: c.lat, lng: c.lng };
}

function createGpsDivIcon(heading = 0) {
  return L.divIcon({
    className: 'gps-leaflet-icon',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `
      <div class="gps-user-marker">
        <div class="gps-heading-cone" style="transform: rotate3d(0,0,1,${heading.toFixed(1)}deg);">
          <svg width="44" height="44" viewBox="0 0 44 44">
            <defs>
              <linearGradient id="gpsConeGrad" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stop-color="#1A73E8" stop-opacity="0.48"/>
                <stop offset="100%" stop-color="#1A73E8" stop-opacity="0.0"/>
              </linearGradient>
            </defs>
            <path d="M22 22 L11 3 A22 22 0 0 1 33 3 Z" fill="url(#gpsConeGrad)"/>
          </svg>
        </div>
        <div class="gps-dot-pulse"></div>
        <div class="gps-dot-core"></div>
      </div>
    `,
  });
}

function createPoiMarkerIcon(category, isSaved) {
  const key = isSaved ? 'saved' : category || 'landmark';
  const meta = CATEGORY_META[key] || CATEGORY_META.landmark;
  return L.divIcon({
    className: 'poi-leaflet-icon',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div class="poi-pin-marker" style="background:${meta.color}">${categoryBadgeSvg(key, 14)}</div>`,
  });
}

function createDroppedPinIcon() {
  return L.divIcon({
    className: 'dropped-pin-leaflet-icon',
    iconSize: [32, 42],
    iconAnchor: [16, 40],
    html: `
      <svg class="dropped-pin-marker" width="32" height="42" viewBox="0 0 32 42" fill="none">
        <path d="M16 1C7.716 1 1 7.716 1 16C1 26.5 16 41 16 41C16 41 31 26.5 31 16C31 7.716 24.284 1 16 1Z" fill="#EA4335" stroke="#FFFFFF" stroke-width="2"/>
        <circle cx="16" cy="15.5" r="5.5" fill="#B31412"/>
      </svg>
    `,
  });
}

// ============================================================================
// Offline Vector Road Overlay (Single Shared Canvas Pass, Zero Redundant Redraws)
// ============================================================================

async function renderOfflineVectorRoads({ forceRedraw = false, forceShow = false } = {}) {
  const shouldShow =
    forceShow || state.offlineMode || !navigator.onLine || state.cachedFallbackSeen;

  if (!shouldShow) {
    if (state.offlineRoadsVisible) {
      offlineRoadLayer.clearLayers();
      state.offlineRoadsVisible = false;
    }
    return;
  }

  if (state.offlineRoadsVisible && !forceRedraw) return;

  offlineRoadLayer.clearLayers();
  state.offlineRoadsVisible = true;

  const graphs = await getAllRoadGraphs();
  const drawnPairs = new Set();

  // Batch road segments into 3 MultiPolylines (casing, major fill, minor fill) for ultra-fast single-pass Canvas drawing
  const casingMajor = [];
  const casingMinor = [];
  const fillTrunk = [];
  const fillPrimary = [];
  const fillMinor = [];

  for (const g of graphs) {
    if (!g.nodes || !g.edges) continue;
    for (const edge of g.edges) {
      const pairKey = edge.from < edge.to ? `${edge.from}-${edge.to}` : `${edge.to}-${edge.from}`;
      if (drawnPairs.has(pairKey)) continue;
      drawnPairs.add(pairKey);

      const a = g.nodes[edge.from];
      const b = g.nodes[edge.to];
      if (!a || !b) continue;

      const seg = [a, b];
      if (edge.highway === 'trunk' || edge.highway === 'motorway') {
        casingMajor.push(seg);
        fillTrunk.push(seg);
      } else if (edge.highway === 'primary') {
        casingMajor.push(seg);
        fillPrimary.push(seg);
      } else {
        casingMinor.push(seg);
        fillMinor.push(seg);
      }
    }
  }

  const opts = { renderer: vectorRenderer, interactive: false };
  if (casingMinor.length) L.polyline(casingMinor, { ...opts, color: '#C7CDD4', weight: 5, opacity: 0.9 }).addTo(offlineRoadLayer);
  if (casingMajor.length) L.polyline(casingMajor, { ...opts, color: '#BFC6CE', weight: 7, opacity: 0.92 }).addTo(offlineRoadLayer);
  if (fillMinor.length) L.polyline(fillMinor, { ...opts, color: '#FFFFFF', weight: 3, opacity: 0.96 }).addTo(offlineRoadLayer);
  if (fillPrimary.length) L.polyline(fillPrimary, { ...opts, color: '#FFF3CD', weight: 5, opacity: 0.96 }).addTo(offlineRoadLayer);
  if (fillTrunk.length) L.polyline(fillTrunk, { ...opts, color: '#FDE293', weight: 5.5, opacity: 0.98 }).addTo(offlineRoadLayer);
}

// ============================================================================
// Map Initialization
// ============================================================================

async function initApp() {
  await ensureSeedData();
  state.offlineMode = Boolean(await getSetting('offlineMode', false));
  state.voiceEnabled = Boolean(await getSetting('voiceEnabled', true));

  const savedViewport = await getSetting('lastViewport', DEFAULT_CENTER);

  // Single hardware-accelerated Canvas renderer for all polylines, circles & offline roads
  vectorRenderer = L.canvas({ padding: 0.5 });

  map = L.map('map', {
    center: [savedViewport.lat ?? DEFAULT_CENTER.lat, savedViewport.lng ?? DEFAULT_CENTER.lng],
    zoom: savedViewport.zoom ?? DEFAULT_CENTER.zoom,
    zoomControl: false,
    preferCanvas: true,
    renderer: vectorRenderer,
    zoomAnimation: true,
    fadeAnimation: true,
    markerZoomAnimation: true,
    inertia: true,
    inertiaDeceleration: 2800,
    inertiaMaxSpeed: 1600,
    wheelDebounceTime: 25,
    wheelPxPerZoomLevel: 90,
    zoomSnap: 1,
    zoomDelta: 1,
  });

  tileLayer = new OfflineTileLayer({
    offlineMode: state.offlineMode,
    onTileActivity: (source) => {
      if (source === 'network') {
        scheduleStorageStatsRefresh();
      } else if (source === 'fallback' && !state.cachedFallbackSeen) {
        state.cachedFallbackSeen = true;
        renderOfflineVectorRoads({ forceShow: true });
      }
    },
  });
  tileLayer.addTo(map);

  offlineRoadLayer = L.layerGroup().addTo(map);
  regionBoundsLayer = L.layerGroup().addTo(map);
  tripLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  poiLayer = L.layerGroup().addTo(map);
  droppedPinLayer = L.layerGroup().addTo(map);

  // Debounced viewport save so rapid panning/zooming never hammers IndexedDB
  map.on('moveend zoomend', () => {
    if (state.selectingDownloadArea) {
      updateDownloadAreaEstimate();
    }
    clearTimeout(viewportSaveTimer);
    viewportSaveTimer = setTimeout(() => {
      const c = map.getCenter();
      setSetting('lastViewport', { lat: c.lat, lng: c.lng, zoom: map.getZoom() }).catch(() => {});
    }, 650);
  });

  // Disable follow-me when user drags map manually
  map.on('dragstart', () => {
    if (state.followGps) {
      state.followGps = false;
      els.btnRecenter.classList.remove('following');
    }
  });

  // Tap/click on map to drop pin & inspect location
  map.on('click', (e) => {
    if (state.selectingDownloadArea || state.navigating) return;
    hideSearchDropdown();
    const { lat, lng } = e.latlng;
    const dropped = {
      id: `pin-${Date.now()}`,
      name: 'Dropped Pin',
      address: formatCoords(lat, lng),
      category: 'custom',
      lat,
      lng,
      notes: '',
      isSaved: false,
      isDropped: true,
    };
    showPlaceCard(dropped, { dropMarker: true });
  });

  // Initialize 60fps Frame-Locked GPS Engine with mobile permission & error callbacks
  gpsEngine = new GPSEngine({
    onPosition: handleGpsPosition,
    onStatus: handleGpsStatus,
    onError: handleGpsError,
    onPermissionChange: handlePermissionStateChange,
  });

  gpsEngine.setManualFix(DEFAULT_CENTER.lat, DEFAULT_CENTER.lng);

  bindEvents();
  updateOfflineUiState();
  await renderPoiMarkers();
  await renderOfflineVectorRoads();
  await refreshStorageStats();
  registerServiceWorker();

  // Actively check & request GPS location on launch (handles mobile PWAs & GPS-off devices)
  await initiateLocationAccessOnStartup();
}

// ============================================================================
// Mobile-Friendly Location Permission & GPS-Off Recovery Flow
// ============================================================================

let locationPromptDismissed = false;
let startupPromptTimer = null;

async function initiateLocationAccessOnStartup() {
  const perm = await gpsEngine.inspectPermission();

  if (perm === 'unsupported') {
    showLocationPrompt('unsupported');
    return;
  }

  if (perm === 'denied') {
    showLocationPrompt('denied');
    return;
  }

  // Trigger browser/OS geolocation prompt immediately via getCurrentPosition()
  gpsEngine.requestLocation({ highAccuracy: true, userInitiated: false });

  // On iOS Safari / installed mobile PWAs, silent startup requests can be held back
  // until a user tap or fail slowly if phone Location is OFF — show the Enable Location
  // card after 900ms if we still don't have a real GPS fix.
  clearTimeout(startupPromptTimer);
  startupPromptTimer = setTimeout(() => {
    if (!gpsEngine.hasRealFix && !gpsEngine.isSimulating() && !locationPromptDismissed) {
      if (gpsEngine.lastErrorCode === 1) {
        showLocationPrompt('denied');
      } else if (gpsEngine.lastErrorCode === 2) {
        showLocationPrompt('unavailable');
      } else if (gpsEngine.lastErrorCode === 3) {
        showLocationPrompt('timeout');
      } else {
        showLocationPrompt('prompt');
      }
    }
  }, 900);
}

function showLocationPrompt(mode = 'prompt') {
  const iconWrap = els.locationPromptBackdrop.querySelector('.loc-prompt-icon-wrap');

  if (mode === 'unavailable') {
    iconWrap?.classList.add('warn');
    els.locPromptTitle.textContent = 'Turn On Device Location';
    els.locPromptDesc.textContent =
      'Your phone’s Location / GPS appears to be turned off, so Wayfinder cannot find your position yet.';
    els.locPromptHint.textContent =
      'Swipe down your phone’s quick settings and switch Location (GPS) ON, then tap Enable Location below.';
    els.locPromptHint.classList.remove('hidden');
    els.btnAllowLocation.textContent = 'Enable Location';
    els.gpsBannerPillText.textContent = 'Turn on GPS';
  } else if (mode === 'denied') {
    iconWrap?.classList.add('warn');
    els.locPromptTitle.textContent = 'Location Permission Needed';
    els.locPromptDesc.textContent =
      'Location access is blocked or turned off on your device. Allow location access so Wayfinder can center on you instead of the default map.';
    els.locPromptHint.textContent =
      'Make sure your phone’s Location toggle is ON, and allow Location for Wayfinder in your browser or phone app permissions, then tap Try Again.';
    els.locPromptHint.classList.remove('hidden');
    els.btnAllowLocation.textContent = 'Try Again';
    els.gpsBannerPillText.textContent = 'Allow Location';
  } else if (mode === 'timeout') {
    iconWrap?.classList.add('warn');
    els.locPromptTitle.textContent = 'Waiting for GPS Signal';
    els.locPromptDesc.textContent =
      'Still trying to get your position. Make sure your device’s Location is turned on and try again.';
    els.locPromptHint.textContent =
      'Indoors, turning on Wi-Fi alongside Location helps your phone lock onto your position much faster.';
    els.locPromptHint.classList.remove('hidden');
    els.btnAllowLocation.textContent = 'Retry Location';
    els.gpsBannerPillText.textContent = 'Retry GPS';
  } else if (mode === 'unsupported') {
    iconWrap?.classList.add('warn');
    els.locPromptTitle.textContent = 'GPS Unavailable';
    els.locPromptDesc.textContent =
      'This browser does not expose GPS location. You can still browse offline maps or use Sim GPS.';
    els.locPromptHint.classList.add('hidden');
    els.btnAllowLocation.textContent = 'Try Again';
    els.gpsBannerPillText.textContent = 'GPS unavailable';
  } else {
    iconWrap?.classList.remove('warn');
    els.locPromptTitle.textContent = 'Enable Your Location';
    els.locPromptDesc.textContent =
      'Allow Wayfinder to access your device’s GPS so the map jumps straight to your real location for live tracking and turn-by-turn navigation.';
    els.locPromptHint.textContent =
      'If your phone’s Location switch is off, turn it ON first, then tap Enable Location below.';
    els.locPromptHint.classList.remove('hidden');
    els.btnAllowLocation.textContent = 'Enable Location';
    els.gpsBannerPillText.textContent = 'Turn on GPS';
  }

  els.locationPromptBackdrop.classList.remove('hidden');
  els.btnGpsBannerPill.classList.add('hidden');
}

function hideLocationPrompt({ showRetryPill = false } = {}) {
  els.locationPromptBackdrop.classList.add('hidden');
  if (showRetryPill && !gpsEngine.hasRealFix && !gpsEngine.isSimulating()) {
    els.btnGpsBannerPill.classList.remove('hidden');
  } else {
    els.btnGpsBannerPill.classList.add('hidden');
  }
}

function handlePermissionStateChange(permState) {
  if (permState === 'granted' && gpsEngine.hasRealFix) {
    hideLocationPrompt({ showRetryPill: false });
  }
}

function handleGpsError({ code, reason, userInitiated }) {
  clearTimeout(startupPromptTimer);
  if (gpsEngine.hasRealFix || gpsEngine.isSimulating()) return;

  const mode = code === 1 ? 'denied' : code === 2 ? 'unavailable' : reason || 'timeout';
  if (!locationPromptDismissed || userInitiated) {
    showLocationPrompt(mode);
  } else {
    els.gpsBannerPillText.textContent = code === 1 ? 'Allow Location' : 'Turn on GPS';
    els.btnGpsBannerPill.classList.remove('hidden');
  }
}

// ============================================================================
// 60fps Frame-Locked GPS Handling, Recording & Live Navigation
// ============================================================================

function handleGpsPosition(fix) {
  const latLng = L.latLng(fix.lat, fix.lng);

  // On the very first real GPS lock, dismiss any prompt and fly straight off default BGC!
  if (fix.isFirstRealFix) {
    clearTimeout(startupPromptTimer);
    locationPromptDismissed = false;
    hideLocationPrompt({ showRetryPill: false });
    state.followGps = true;
    els.btnRecenter.classList.add('following');
    map.flyTo(latLng, 16, { duration: 0.7 });
    showToast('Located your live GPS position');
  }

  if (!gpsMarker) {
    const initRadius = Math.min(180, fix.accuracy || 15);
    lastAccuracyRadius = initRadius;

    gpsAccuracyCircle = L.circle(latLng, {
      renderer: vectorRenderer,
      radius: initRadius,
      color: '#1A73E8',
      weight: 1,
      opacity: 0.3,
      fillColor: '#1A73E8',
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(map);

    gpsMarker = L.marker(latLng, {
      icon: createGpsDivIcon(fix.heading || 0),
      zIndexOffset: 1000,
      interactive: false,
    }).addTo(map);

    gpsConeEl = gpsMarker.getElement()?.querySelector('.gps-heading-cone') || null;
    lastConeDeg = fix.heading || 0;
  } else {
    gpsMarker.setLatLng(latLng);
    gpsAccuracyCircle.setLatLng(latLng);

    // Only mutate accuracy circle radius if it actually shifted by > 1.5m
    const nextRadius = Math.min(180, fix.accuracy || 15);
    if (Math.abs(nextRadius - lastAccuracyRadius) > 1.5) {
      lastAccuracyRadius = nextRadius;
      gpsAccuracyCircle.setRadius(nextRadius);
    }

    // GPU-composited rotation via cached DOM reference (zero querySelector per frame)
    const deg = fix.heading || 0;
    if (Math.abs(deg - lastConeDeg) >= 0.25) {
      lastConeDeg = deg;
      if (!gpsConeEl) {
        gpsConeEl = gpsMarker.getElement()?.querySelector('.gps-heading-cone') || null;
      }
      if (gpsConeEl) {
        gpsConeEl.style.transform = `rotate3d(0,0,1,${deg.toFixed(1)}deg)`;
      }
    }
  }

  // Frame-locked camera follow: avoids Leaflet pan-animation restart stutter during 60fps updates
  if (state.followGps && !fix.isFirstRealFix) {
    if (fix.isFrameUpdate) {
      map.setView(latLng, map.getZoom(), { animate: false });
    } else {
      map.panTo(latLng, { animate: true, duration: 0.4 });
    }
  }

  // Throttle & diff bottom-left telemetry DOM updates (~5.5 Hz) to eliminate layout thrash
  const now = performance.now();
  if (!fix.isFrameUpdate || now - lastHudDomUpdate >= 180) {
    lastHudDomUpdate = now;
    const speedStr = String(Math.round(fix.speedKmh || 0));
    if (speedStr !== lastHudSpeedStr) {
      lastHudSpeedStr = speedStr;
      els.hudSpeed.textContent = speedStr;
    }
    const brg = Math.round(fix.heading || 0);
    const coordsStr = `${formatCoords(fix.lat, fix.lng)} · ${bearingToShortCardinal(brg)} ${brg}°`;
    if (coordsStr !== lastHudCoordsStr) {
      lastHudCoordsStr = coordsStr;
      els.hudCoords.textContent = coordsStr;
    }
  }

  // Feed live Trip Recorder
  if (state.recording.active && !state.recording.paused) {
    recordTrackPoint(fix);
  }

  // Feed live Turn-by-Turn Navigation (throttled HUD updates, instant step trigger)
  if (state.navigating && state.activeRoute) {
    updateActiveNavigationProgress(fix, now);
  }
}

function handleGpsStatus(status, message) {
  els.hudGpsDot.className = `gps-signal-dot ${status}`;
  els.hudGpsLabel.textContent =
    status === 'locked'
      ? 'GPS locked'
      : status === 'simulated'
      ? 'GPS simulated'
      : status === 'searching'
      ? 'Searching GPS...'
      : status === 'denied'
      ? 'GPS blocked'
      : 'GPS off';

  if (status === 'locked') {
    els.hudGpsLabel.title = message;
  }
}

// ============================================================================
// POI Markers, Search & Place Details Card
// ============================================================================

async function renderPoiMarkers() {
  poiLayer.clearLayers();
  const places = await getAllPlaces();

  const visible = places.filter((p) => {
    if (!state.activeCategory) return p.isSaved || p.isBuiltIn;
    if (state.activeCategory === 'saved') return p.isSaved;
    return p.category === state.activeCategory;
  });

  for (const place of visible) {
    const marker = L.marker([place.lat, place.lng], {
      icon: createPoiMarkerIcon(place.category, place.isSaved),
      title: place.name,
    });
    marker.bindTooltip(place.name, { direction: 'top', offset: [0, -14] });
    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (state.selectingDownloadArea || state.navigating) return;
      showPlaceCard(place, { dropMarker: false });
    });
    marker.addTo(poiLayer);
  }
}

function showPlaceCard(place, { dropMarker = false } = {}) {
  state.selectedPlace = place;
  droppedPinLayer.clearLayers();
  if (dropMarker) {
    L.marker([place.lat, place.lng], { icon: createDroppedPinIcon() }).addTo(droppedPinLayer);
  }

  const ref = getCurrentLocationPoint();
  const dist = haversineDistance(ref, place);
  const catKey = place.isSaved ? 'saved' : place.category || 'landmark';
  const meta = CATEGORY_META[catKey] || CATEGORY_META.landmark;

  els.placeCardCategory.textContent = meta.label;
  els.placeCardCategory.style.background = meta.bg;
  els.placeCardCategory.style.color = meta.color;
  els.placeCardDistance.textContent = `${formatDistance(dist)} away`;
  els.placeCardName.textContent = place.name;
  els.placeCardAddress.textContent = place.address || formatCoords(place.lat, place.lng);

  if (place.notes) {
    els.placeCardNotes.textContent = place.notes;
    els.placeCardNotes.classList.remove('hidden');
  } else {
    els.placeCardNotes.classList.add('hidden');
  }

  els.btnPlaceSave.classList.toggle('saved-active', Boolean(place.isSaved));
  els.btnPlaceSaveLabel.textContent = place.isSaved ? 'Saved' : 'Save';
  els.placeSaveForm.classList.add('hidden');
  els.placeCard.classList.remove('hidden');
}

function hidePlaceCard() {
  state.selectedPlace = null;
  droppedPinLayer.clearLayers();
  els.placeCard.classList.add('hidden');
  els.placeSaveForm.classList.add('hidden');
}

async function handleSearchInput(query) {
  els.btnClearSearch.classList.toggle('hidden', !query.trim());
  const ref = getCurrentLocationPoint();
  const hits = await searchPlaces(query, ref, {
    offlineMode: state.offlineMode,
    category: state.activeCategory,
  });

  if (hits.length === 0) {
    els.searchResults.innerHTML = `<div class="search-empty">No offline places matched "${escapeHtml(query)}". Try coordinates like 14.5547, 121.0244.</div>`;
    els.searchResults.classList.remove('hidden');
    return;
  }

  els.searchResults.innerHTML = hits
    .map((item, idx) => {
      const catKey = item.isSaved ? 'saved' : item.category || 'landmark';
      const meta = CATEGORY_META[catKey] || CATEGORY_META.landmark;
      const badge = item.source === 'online' ? 'Online' : item.source === 'coords' ? 'GPS' : 'Offline';
      return `
        <button class="search-item" data-hit-idx="${idx}" role="option">
          <span class="search-item-icon" style="background:${meta.bg};color:${meta.color}">
            ${categoryBadgeSvg(catKey, 16)}
          </span>
          <span class="search-item-body">
            <div class="search-item-title">${escapeHtml(item.name)}</div>
            <div class="search-item-sub">${escapeHtml(item.address || '')} · ${badge}</div>
          </span>
          <span class="search-item-dist">${formatDistance(item.distance || 0)}</span>
        </button>
      `;
    })
    .join('');

  els.searchResults.classList.remove('hidden');

  els.searchResults.querySelectorAll('.search-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const hit = hits[Number(btn.dataset.hitIdx)];
      if (!hit) return;
      hideSearchDropdown();
      els.searchInput.value = hit.name;
      els.btnClearSearch.classList.remove('hidden');
      if (hit.source === 'online') {
        await cacheSearchResult(hit);
      }
      state.followGps = false;
      els.btnRecenter.classList.remove('following');
      map.flyTo([hit.lat, hit.lng], Math.max(15, map.getZoom()), { duration: 0.55 });
      showPlaceCard(hit, { dropMarker: hit.source === 'coords' || hit.source === 'online' });
    });
  });
}

function hideSearchDropdown() {
  els.searchResults.classList.add('hidden');
}

// ============================================================================
// Directions & Turn-by-Turn Navigation
// ============================================================================

function openDirectionsPanel(destination = null) {
  hidePlaceCard();
  hideSearchDropdown();
  closeDrawer();
  els.topSearchCluster.classList.add('hidden');
  els.directionsPanel.classList.remove('hidden');

  if (!state.routeOrigin) {
    els.routeOriginInput.value = 'Your GPS location';
  }
  if (destination) {
    state.routeDest = destination;
    els.routeDestInput.value = destination.name;
    calculateAndDisplayRoute();
  } else if (state.routeDest) {
    els.routeDestInput.value = state.routeDest.name;
    calculateAndDisplayRoute();
  } else {
    els.routeDestInput.focus();
  }
}

function closeDirectionsPanel() {
  els.directionsPanel.classList.add('hidden');
  els.topSearchCluster.classList.remove('hidden');
  els.routeAutocomplete.classList.add('hidden');
  if (!state.navigating) {
    clearRouteOverlay();
    state.activeRoute = null;
  }
}

function clearRouteOverlay() {
  routeLayer.clearLayers();
}

async function calculateAndDisplayRoute() {
  if (!state.routeDest) return;
  const origin = state.routeOrigin || {
    ...getCurrentLocationPoint(),
    name: 'Your location',
  };

  els.routeEmptyHint.classList.add('hidden');
  els.routeSummaryCard.classList.remove('hidden');
  els.routeDuration.textContent = 'Calculating...';
  els.routeDistance.textContent = '';

  const route = await computeRoute(origin, state.routeDest, state.routeMode, {
    offlineMode: state.offlineMode,
  });
  state.activeRoute = route;

  // Precompute O(1) suffix remaining distances per maneuver step
  const stepRem = new Float64Array(route.steps.length + 1);
  for (let i = route.steps.length - 1; i >= 0; i--) {
    stepRem[i] = stepRem[i + 1] + (route.steps[i].distance || 0);
  }
  state.navStepRemDist = stepRem;

  // Render route onto shared Canvas renderer for locked 60fps panning
  clearRouteOverlay();
  const latLngs = route.coordinates.map((c) => [c.lat, c.lng]);

  const isDirect = route.source === 'offline-direct';
  L.polyline(latLngs, {
    renderer: vectorRenderer,
    color: isDirect ? '#B06000' : '#174EA6',
    weight: 9,
    opacity: 0.85,
    dashArray: isDirect ? '8 8' : null,
    interactive: false,
  }).addTo(routeLayer);

  L.polyline(latLngs, {
    renderer: vectorRenderer,
    color: isDirect ? '#F9AB00' : '#4285F4',
    weight: 5.5,
    opacity: 1,
    dashArray: isDirect ? '8 8' : null,
    interactive: false,
  }).addTo(routeLayer);

  L.circleMarker([origin.lat, origin.lng], {
    renderer: vectorRenderer,
    radius: 7,
    color: '#1A73E8',
    weight: 3,
    fillColor: '#FFFFFF',
    fillOpacity: 1,
    interactive: false,
  }).addTo(routeLayer);

  L.marker([state.routeDest.lat, state.routeDest.lng], {
    icon: createDroppedPinIcon(),
  }).addTo(routeLayer);

  state.followGps = false;
  els.btnRecenter.classList.remove('following');
  const bounds = L.latLngBounds(latLngs);
  if (bounds.isValid()) {
    map.fitBounds(bounds, {
      paddingTopLeft: [window.innerWidth > 720 ? 420 : 36, 60],
      paddingBottomRight: [60, 80],
      animate: true,
      duration: 0.45,
    });
  }

  els.routeDuration.textContent = formatDuration(route.durationSec);
  els.routeDistance.textContent = `(${formatDistance(route.distanceMeters)})`;
  els.routeEtaLine.textContent = `Arrive by ${formatETA(route.durationSec)}`;

  const badgeLabels = {
    'osrm-online': 'OSRM Street Route',
    'offline-astar': 'Offline A* Streets',
    'cached-route': 'Cached Offline Route',
    'offline-direct': 'Direct Offline Bearing',
  };
  els.routeSourceBadge.textContent = badgeLabels[route.source] || 'Offline Route';
  els.routeSourceBadge.classList.toggle('direct', route.source === 'offline-direct');

  els.routeStepsList.innerHTML = route.steps
    .map(
      (s) => `
      <li class="route-step-row">
        <span class="route-step-icon">${maneuverIconSvg(s.modifier, 16)}</span>
        <div class="route-step-text">
          <div>${escapeHtml(s.instruction)}</div>
          ${s.distance > 0 ? `<div class="route-step-dist">${formatDistance(s.distance)}</div>` : ''}
        </div>
      </li>
    `
    )
    .join('');
}

function startActiveNavigation({ simulate = false } = {}) {
  if (!state.activeRoute) return;
  state.navigating = true;
  state.navStepIndex = 0;
  state.lastSpokenStep = -1;
  lastNavStepRendered = -1;
  lastNavStepDistStr = '';
  lastNavRemDurStr = '';
  lastNavRemDistStr = '';
  lastNavRemEtaStr = '';
  state.followGps = true;
  els.btnRecenter.classList.add('following');

  els.directionsPanel.classList.add('hidden');
  els.topSearchCluster.classList.add('hidden');
  els.statusCluster.classList.add('hidden');
  els.placeCard.classList.add('hidden');

  els.navBanner.classList.remove('hidden');
  els.navBottomSheet.classList.remove('hidden');
  els.btnNavVoice.classList.toggle('muted', !state.voiceEnabled);

  renderNavHudStep(0, state.activeRoute.distanceMeters, state.activeRoute.durationSec);
  speakStep(state.activeRoute.steps[0]?.instruction);

  if (simulate) {
    const simSpeed = state.routeMode === 'walking' ? 12 : state.routeMode === 'cycling' ? 24 : 45;
    // Zoom smoothly once to street navigation level before frame-locked tracking begins
    const startPt = state.activeRoute.coordinates[0];
    if (startPt) {
      map.setView([startPt.lat, startPt.lng], Math.max(16, map.getZoom()), { animate: false });
    }
    gpsEngine.startSimulation({
      path: state.activeRoute.coordinates,
      speedKmh: simSpeed,
      loop: false,
      onFinish: () => {
        showToast(`Arrived at ${state.activeRoute?.destination?.name || 'destination'}!`);
        speakStep(`You have arrived at ${state.activeRoute?.destination?.name || 'your destination'}.`);
        updateSimButtonsUi();
      },
    });
    updateSimButtonsUi();
  } else if (gpsEngine.lastFix) {
    map.flyTo([gpsEngine.lastFix.lat, gpsEngine.lastFix.lng], 17, { duration: 0.55 });
  }
}

function exitActiveNavigation() {
  state.navigating = false;
  if (gpsEngine.isSimulating()) {
    gpsEngine.stopSimulation();
    updateSimButtonsUi();
  }
  els.navBanner.classList.add('hidden');
  els.navBottomSheet.classList.add('hidden');
  els.topSearchCluster.classList.remove('hidden');
  els.statusCluster.classList.remove('hidden');
  clearRouteOverlay();
  state.activeRoute = null;
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function updateActiveNavigationProgress(fix, now) {
  const route = state.activeRoute;
  if (!route || !route.steps || route.steps.length === 0) return;

  const steps = route.steps;
  let stepAdvanced = false;
  while (state.navStepIndex < steps.length - 1) {
    const nextStep = steps[state.navStepIndex + 1];
    if (nextStep?.location && haversineDistance(fix, nextStep.location) < 38) {
      state.navStepIndex++;
      stepAdvanced = true;
    } else {
      break;
    }
  }

  // Throttle DOM updates to ~5 Hz unless a new maneuver step just triggered
  if (!stepAdvanced && now - lastNavDomUpdate < 200) return;
  lastNavDomUpdate = now;

  const currentStep = steps[state.navStepIndex];
  const nextStep = steps[state.navStepIndex + 1];

  const targetPoint = nextStep?.location || route.destination;
  const distToManeuver = haversineDistance(fix, targetPoint);

  // O(1) remaining distance via precomputed suffix table
  const suffixDist = state.navStepRemDist[state.navStepIndex + 1] || 0;
  const remDist = distToManeuver + suffixDist;
  const avgSpeedMps = Math.max(
    1.4,
    fix.speedMps > 1 ? fix.speedMps : route.distanceMeters / Math.max(1, route.durationSec)
  );
  const remSec = remDist / avgSpeedMps;

  renderNavHudStep(state.navStepIndex, remDist, remSec, distToManeuver);

  if (state.navStepIndex !== state.lastSpokenStep) {
    state.lastSpokenStep = state.navStepIndex;
    speakStep(currentStep.instruction);
  }
}

function renderNavHudStep(stepIdx, remDist, remSec, distToNext = null) {
  const steps = state.activeRoute?.steps || [];
  const step = steps[stepIdx] || steps[0];
  const next = steps[stepIdx + 1];
  if (!step) return;

  // Only replace SVG & instruction DOM nodes when step index actually changes
  if (stepIdx !== lastNavStepRendered) {
    lastNavStepRendered = stepIdx;
    els.navManeuverIcon.innerHTML = maneuverIconSvg(step.modifier, 30);
    els.navStepInstruction.textContent = step.instruction;

    if (next) {
      els.navThenBar.classList.remove('hidden');
      els.navNextInstruction.textContent = next.instruction;
    } else {
      els.navThenBar.classList.add('hidden');
    }
  }

  const displayDist = distToNext !== null ? distToNext : step.distance || 0;
  const stepDistStr = step.modifier === 'arrive' ? 'Arriving' : formatDistance(displayDist);
  if (stepDistStr !== lastNavStepDistStr) {
    lastNavStepDistStr = stepDistStr;
    els.navStepDistance.textContent = stepDistStr;
  }

  const remDurStr = formatDuration(remSec);
  if (remDurStr !== lastNavRemDurStr) {
    lastNavRemDurStr = remDurStr;
    els.navRemDuration.textContent = remDurStr;
  }

  const remDistStr = formatDistance(remDist);
  if (remDistStr !== lastNavRemDistStr) {
    lastNavRemDistStr = remDistStr;
    els.navRemDistance.textContent = remDistStr;
  }

  const remEtaStr = `ETA ${formatETA(remSec)}`;
  if (remEtaStr !== lastNavRemEtaStr) {
    lastNavRemEtaStr = remEtaStr;
    els.navRemEta.textContent = remEtaStr;
  }
}

function speakStep(text) {
  if (!state.voiceEnabled || !text || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on headless browsers
  }
}

// ============================================================================
// Trip Recording & GPX Export/Import
// ============================================================================

function startTripRecording() {
  if (state.recording.active) return;

  tripLayer.clearLayers();
  state.viewedTripId = null;

  const rec = state.recording;
  rec.active = true;
  rec.paused = false;
  rec.startedAt = Date.now();
  rec.elapsedSec = 0;
  rec.distanceMeters = 0;
  rec.maxSpeedKmh = 0;
  rec.points = [];

  liveRecordingLine = L.polyline([], {
    renderer: vectorRenderer,
    color: '#EA4335',
    weight: 5,
    opacity: 0.92,
    interactive: false,
  }).addTo(tripLayer);

  if (gpsEngine.lastFix) {
    recordTrackPoint(gpsEngine.lastFix);
  }

  rec.timerId = setInterval(() => {
    if (!rec.paused) {
      rec.elapsedSec++;
      updateRecordingHud();
    }
  }, 1000);

  els.btnToggleRecord.classList.add('recording');
  els.recordingHud.classList.remove('hidden', 'paused');
  els.recStateLabel.textContent = 'REC';
  els.btnRecPause.textContent = 'Pause';
  updateRecordingHud();
  showToast('Trip recording started');
}

function recordTrackPoint(fix) {
  const rec = state.recording;
  const last = rec.points[rec.points.length - 1];

  if (last) {
    const d = haversineDistance(last, fix);
    // Decimate high-frequency 60fps points to ~5m spacing for crisp, lean GPX tracks
    if (d < 5 && Date.now() - last.ts < 3500) return;
    rec.distanceMeters += d;
  }

  const speedKmh = fix.speedKmh || 0;
  if (speedKmh > rec.maxSpeedKmh) rec.maxSpeedKmh = speedKmh;

  rec.points.push({
    lat: fix.lat,
    lng: fix.lng,
    alt: fix.altitude ?? 20,
    speed: fix.speedMps || 0,
    accuracy: fix.accuracy || 10,
    ts: fix.timestamp || Date.now(),
  });

  if (liveRecordingLine) {
    liveRecordingLine.addLatLng([fix.lat, fix.lng]);
  }
  updateRecordingHud();
}

function togglePauseRecording() {
  const rec = state.recording;
  if (!rec.active) return;
  rec.paused = !rec.paused;
  els.recordingHud.classList.toggle('paused', rec.paused);
  els.recStateLabel.textContent = rec.paused ? 'PAUSED' : 'REC';
  els.btnRecPause.textContent = rec.paused ? 'Resume' : 'Pause';
}

async function stopAndSaveRecording() {
  const rec = state.recording;
  if (!rec.active) return;

  clearInterval(rec.timerId);
  rec.active = false;
  rec.paused = false;

  els.btnToggleRecord.classList.remove('recording');
  els.recordingHud.classList.add('hidden');

  if (rec.points.length < 2) {
    tripLayer.clearLayers();
    showToast('Trip too short to save (needs movement)');
    return;
  }

  const durationSec = Math.max(1, rec.elapsedSec);
  const avgSpeedKmh = (rec.distanceMeters / durationSec) * 3.6;
  const timeLabel = new Date(rec.startedAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  const trip = {
    id: `trip-${Date.now()}`,
    name: `GPS Track · ${timeLabel}`,
    startedAt: rec.startedAt,
    endedAt: Date.now(),
    distanceMeters: rec.distanceMeters,
    durationSec,
    avgSpeedKmh: Number(avgSpeedKmh.toFixed(1)),
    maxSpeedKmh: Number(rec.maxSpeedKmh.toFixed(1)),
    points: rec.points,
  };

  await saveTrip(trip);
  await renderTripsList();
  showToast(`Saved trip (${formatDistance(trip.distanceMeters)}) — export GPX in Trips`);
}

function updateRecordingHud() {
  const rec = state.recording;
  els.recDuration.textContent = formatStopwatch(rec.elapsedSec);
  els.recDistance.textContent = formatDistance(rec.distanceMeters);
  els.recSpeed.textContent = `${Math.round(gpsEngine.lastFix?.speedKmh || 0)} km/h`;
}

function displaySavedTripOnMap(trip) {
  tripLayer.clearLayers();
  state.viewedTripId = trip.id;

  const latLngs = (trip.points || []).map((p) => [p.lat, p.lng]);
  if (latLngs.length < 2) return;

  L.polyline(latLngs, { renderer: vectorRenderer, color: '#0D652D', weight: 7, opacity: 0.35, interactive: false }).addTo(tripLayer);
  L.polyline(latLngs, { renderer: vectorRenderer, color: '#188038', weight: 4.5, opacity: 0.95, interactive: false }).addTo(tripLayer);

  L.circleMarker(latLngs[0], {
    renderer: vectorRenderer,
    radius: 6,
    color: '#188038',
    fillColor: '#FFFFFF',
    fillOpacity: 1,
    weight: 3,
  })
    .bindTooltip('Start')
    .addTo(tripLayer);

  L.circleMarker(latLngs[latLngs.length - 1], {
    renderer: vectorRenderer,
    radius: 6,
    color: '#EA4335',
    fillColor: '#EA4335',
    fillOpacity: 1,
    weight: 2,
  })
    .bindTooltip('Finish')
    .addTo(tripLayer);

  state.followGps = false;
  els.btnRecenter.classList.remove('following');
  map.fitBounds(L.latLngBounds(latLngs), { padding: [60, 60] });
  closeDrawer();
  showToast(`Viewing track: ${trip.name}`);
}

// ============================================================================
// Offline Map Area Downloader & Drawer Lists
// ============================================================================

function getSelectedFrameBounds() {
  const frameRect = els.regionSelectorFrame.getBoundingClientRect();
  const mapRect = map.getContainer().getBoundingClientRect();

  const nwPoint = L.point(frameRect.left - mapRect.left, frameRect.top - mapRect.top);
  const sePoint = L.point(frameRect.right - mapRect.left, frameRect.bottom - mapRect.top);

  const nw = map.containerPointToLatLng(nwPoint);
  const se = map.containerPointToLatLng(sePoint);

  return {
    north: nw.lat,
    west: nw.lng,
    south: se.lat,
    east: se.lng,
  };
}

function getSelectedZoomRange() {
  const retinaBoost = L.Browser.retina ? 1 : 0;
  const mode = els.selectRegionDetail.value;
  if (mode === 'overview') return { minZoom: 12 + retinaBoost, maxZoom: 14 + retinaBoost };
  if (mode === 'high') return { minZoom: 14 + retinaBoost, maxZoom: Math.min(18, 16 + retinaBoost) };
  return { minZoom: 13 + retinaBoost, maxZoom: 15 + retinaBoost };
}

function enterDownloadAreaMode() {
  closeDrawer();
  hidePlaceCard();
  state.selectingDownloadArea = true;
  els.topSearchCluster.classList.add('hidden');
  els.statusCluster.classList.add('hidden');
  els.regionSelectorOverlay.classList.remove('hidden');
  els.downloadSheet.classList.remove('hidden');
  els.downloadProgressWrap.classList.add('hidden');
  els.btnStartDownload.classList.remove('hidden');
  els.btnAbortDownload.classList.add('hidden');
  els.btnStartDownload.disabled = false;
  updateDownloadAreaEstimate();
}

function exitDownloadAreaMode() {
  if (state.downloadAbortController) {
    state.downloadAbortController.abort();
    state.downloadAbortController = null;
  }
  state.selectingDownloadArea = false;
  els.regionSelectorOverlay.classList.add('hidden');
  els.downloadSheet.classList.add('hidden');
  if (!state.navigating) {
    els.topSearchCluster.classList.remove('hidden');
    els.statusCluster.classList.remove('hidden');
  }
}

function updateDownloadAreaEstimate() {
  const bounds = getSelectedFrameBounds();
  const { minZoom, maxZoom } = getSelectedZoomRange();
  const rawCount = countTilesInBounds(bounds, minZoom, maxZoom);
  const capped = Math.min(rawCount, 1500);
  const estBytes = capped * 18500;

  els.downloadEstimateText.textContent =
    rawCount > 1500
      ? `Zoom in closer (${rawCount} tiles exceeds 1,500 tile cap)`
      : `${capped} street tiles (z${minZoom}–z${maxZoom})`;
  els.downloadEstimateSize.textContent = `~${formatBytes(estBytes)}`;
}

async function runRegionDownload() {
  if (state.offlineMode || !navigator.onLine) {
    showToast('Switch to Online mode to download a new offline map area');
    return;
  }

  const bounds = getSelectedFrameBounds();
  const { minZoom, maxZoom } = getSelectedZoomRange();
  const name = els.inputRegionName.value.trim() || 'Offline Map Area';
  const includeRoads = els.checkIncludeRoads.checked;

  const abortController = new AbortController();
  state.downloadAbortController = abortController;

  els.downloadProgressWrap.classList.remove('hidden');
  els.downloadProgressFill.style.width = '4%';
  els.downloadProgressLabel.textContent = 'Starting tile download...';
  els.btnStartDownload.classList.add('hidden');
  els.btnAbortDownload.classList.remove('hidden');

  try {
    const region = await downloadOfflineRegion({
      name,
      bounds,
      minZoom,
      maxZoom,
      includeRoadsAndPois: includeRoads,
      signal: abortController.signal,
      onProgress: (p) => {
        els.downloadProgressFill.style.width = `${p.percent}%`;
        if (p.phase === 'tiles') {
          els.downloadProgressLabel.textContent = `Caching tiles ${p.completed}/${p.total} (${formatBytes(p.totalBytes)})`;
        } else if (p.phase === 'roads') {
          els.downloadProgressLabel.textContent = 'Downloading offline street graph & POIs...';
        } else {
          els.downloadProgressLabel.textContent = 'Offline pack ready!';
        }
      },
    });

    state.downloadAbortController = null;
    exitDownloadAreaMode();
    await refreshStorageStats();
    await renderRegionsList();
    await renderPoiMarkers();
    await renderOfflineVectorRoads({ forceRedraw: true });
    showToast(`Downloaded "${region.name}" (${region.tileCount} tiles saved offline)`);
    openDrawer('offline');
  } catch (err) {
    state.downloadAbortController = null;
    if (err.name === 'AbortError') {
      showToast('Offline map download cancelled');
    } else {
      showToast('Download finished with limited connectivity');
    }
    els.btnStartDownload.classList.remove('hidden');
    els.btnAbortDownload.classList.add('hidden');
  }
}

let statsRefreshTimer = null;
function scheduleStorageStatsRefresh() {
  clearTimeout(statsRefreshTimer);
  statsRefreshTimer = setTimeout(() => {
    refreshStorageStats();
  }, 1400);
}

async function refreshStorageStats() {
  const [tileStats, regions, graphs] = await Promise.all([
    getTileStats(),
    getAllRegions(),
    getAllRoadGraphs(),
  ]);

  els.storageUsageText.textContent = `${tileStats.count} tiles · ${formatBytes(tileStats.totalBytes)}`;
  const pct = Math.min(100, Math.max(4, Math.round((tileStats.totalBytes / (50 * 1024 * 1024)) * 100)));
  els.storageBarFill.style.width = `${pct}%`;
  els.storageRoadsText.textContent = `${graphs.length} offline street ${graphs.length === 1 ? 'graph' : 'graphs'} ready`;

  els.cachedTilesBadge.textContent =
    regions.length > 0
      ? `${regions.length} ${regions.length === 1 ? 'Area' : 'Areas'} · ${tileStats.count} tiles`
      : tileStats.count > 0
      ? `${tileStats.count} tiles cached`
      : 'Offline Maps';
}

async function renderRegionsList() {
  const regions = await getAllRegions();
  regionBoundsLayer.clearLayers();

  const builtInCard = `
    <div class="list-card">
      <div class="list-card-top">
        <div>
          <div class="list-card-title">Makati CBD & BGC Starter Pack</div>
          <div class="list-card-meta">Built-in offline street routing graph · 22 offline POIs</div>
        </div>
        <span class="source-badge">Built-in</span>
      </div>
      <div class="list-card-actions">
        <button class="mini-btn primary" id="btn-jump-builtin">Go to area</button>
      </div>
    </div>
  `;

  const userCards = regions
    .map((r) => {
      L.rectangle(
        [
          [r.bounds.south, r.bounds.west],
          [r.bounds.north, r.bounds.east],
        ],
        {
          renderer: vectorRenderer,
          color: '#1A73E8',
          weight: 1.5,
          dashArray: '5 5',
          fillOpacity: 0.04,
          interactive: false,
        }
      ).addTo(regionBoundsLayer);

      const extras = [
        `${r.tileCount} tiles`,
        formatBytes(r.sizeBytes),
        r.hasRoadGraph ? 'Offline roads' : null,
        r.poiCount ? `${r.poiCount} POIs` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      return `
        <div class="list-card">
          <div class="list-card-top">
            <div>
              <div class="list-card-title">${escapeHtml(r.name)}</div>
              <div class="list-card-meta">${extras}</div>
            </div>
            <span class="source-badge">z${r.minZoom}–${r.maxZoom}</span>
          </div>
          <div class="list-card-actions">
            <button class="mini-btn primary" data-goto-region="${r.id}">Go to area</button>
            <button class="mini-btn danger" data-del-region="${r.id}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');

  els.regionsList.innerHTML = builtInCard + userCards;

  $('btn-jump-builtin')?.addEventListener('click', () => {
    closeDrawer();
    state.followGps = false;
    map.flyTo([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], 15, { duration: 0.55 });
  });

  els.regionsList.querySelectorAll('[data-goto-region]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const reg = regions.find((x) => x.id === btn.dataset.gotoRegion);
      if (!reg) return;
      closeDrawer();
      state.followGps = false;
      map.fitBounds(
        [
          [reg.bounds.south, reg.bounds.west],
          [reg.bounds.north, reg.bounds.east],
        ],
        { padding: [40, 40] }
      );
    });
  });

  els.regionsList.querySelectorAll('[data-del-region]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await deleteRegion(btn.dataset.delRegion);
      clearMemoryTileCache();
      await refreshStorageStats();
      await renderRegionsList();
      await renderOfflineVectorRoads({ forceRedraw: true });
      showToast('Deleted offline map region');
    });
  });
}

async function renderSavedPlacesList() {
  const places = await getAllPlaces();
  const filtered =
    state.savedDrawerFilter === 'saved' ? places.filter((p) => p.isSaved) : places;

  if (filtered.length === 0) {
    els.savedPlacesList.innerHTML = `<div class="panel-empty">No saved places yet. Tap anywhere on the map to drop a pin and save it offline.</div>`;
    return;
  }

  els.savedPlacesList.innerHTML = filtered
    .map((p) => {
      const catMeta = CATEGORY_META[p.isSaved ? 'saved' : p.category] || CATEGORY_META.landmark;
      return `
        <div class="list-card">
          <div class="list-card-top">
            <div>
              <div class="list-card-title">${escapeHtml(p.name)}</div>
              <div class="list-card-meta">${escapeHtml(p.address || formatCoords(p.lat, p.lng))}</div>
            </div>
            <span class="badge-pill" style="background:${catMeta.bg};color:${catMeta.color}">${catMeta.label}</span>
          </div>
          <div class="list-card-actions">
            <button class="mini-btn primary" data-fly-place="${p.id}">View</button>
            <button class="mini-btn" data-nav-place="${p.id}">Directions</button>
            ${!p.isBuiltIn ? `<button class="mini-btn danger" data-del-place="${p.id}">Delete</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  els.savedPlacesList.querySelectorAll('[data-fly-place]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = places.find((x) => x.id === btn.dataset.flyPlace);
      if (!p) return;
      closeDrawer();
      state.followGps = false;
      map.flyTo([p.lat, p.lng], 16, { duration: 0.55 });
      showPlaceCard(p);
    });
  });

  els.savedPlacesList.querySelectorAll('[data-nav-place]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = places.find((x) => x.id === btn.dataset.navPlace);
      if (!p) return;
      openDirectionsPanel(p);
    });
  });

  els.savedPlacesList.querySelectorAll('[data-del-place]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await deletePlace(btn.dataset.delPlace);
      await renderSavedPlacesList();
      await renderPoiMarkers();
      showToast('Removed saved pin');
    });
  });
}

async function renderTripsList() {
  const trips = await getAllTrips();
  if (trips.length === 0) {
    els.tripsList.innerHTML = `<div class="panel-empty">No recorded tracks yet. Tap "Start Recording" (or the red record button) and move with real or simulated GPS, or import a .gpx file.</div>`;
    return;
  }

  els.tripsList.innerHTML = trips
    .map((t) => {
      const dateStr = new Date(t.startedAt).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
      return `
        <div class="list-card">
          <div class="list-card-top">
            <div>
              <div class="list-card-title">${escapeHtml(t.name)}</div>
              <div class="list-card-meta">
                ${dateStr} · ${formatDistance(t.distanceMeters)} · ${formatStopwatch(t.durationSec)}<br/>
                Avg ${t.avgSpeedKmh} km/h · Max ${t.maxSpeedKmh} km/h · ${t.points?.length || 0} pts
              </div>
            </div>
          </div>
          <div class="list-card-actions">
            <button class="mini-btn primary" data-view-trip="${t.id}">View on Map</button>
            <button class="mini-btn" data-export-gpx="${t.id}">Export GPX</button>
            <button class="mini-btn danger" data-del-trip="${t.id}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');

  els.tripsList.querySelectorAll('[data-view-trip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = trips.find((x) => x.id === btn.dataset.viewTrip);
      if (trip) displaySavedTripOnMap(trip);
    });
  });

  els.tripsList.querySelectorAll('[data-export-gpx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = trips.find((x) => x.id === btn.dataset.exportGpx);
      if (trip) {
        downloadTripGPX(trip);
        showToast(`Exported ${trip.name}.gpx`);
      }
    });
  });

  els.tripsList.querySelectorAll('[data-del-trip]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delTrip;
      await deleteTrip(id);
      if (state.viewedTripId === id) {
        tripLayer.clearLayers();
        state.viewedTripId = null;
      }
      await renderTripsList();
      showToast('Trip deleted');
    });
  });
}

// ============================================================================
// Drawer & Offline Mode Helpers
// ============================================================================

function openDrawer(tab = 'offline') {
  els.drawerBackdrop.classList.remove('hidden');
  els.mainDrawer.classList.remove('hidden');
  switchDrawerTab(tab);
}

function closeDrawer() {
  els.drawerBackdrop.classList.add('hidden');
  els.mainDrawer.classList.add('hidden');
}

function switchDrawerTab(tab) {
  document.querySelectorAll('.drawer-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  els.panelOffline.classList.toggle('hidden', tab !== 'offline');
  els.panelSaved.classList.toggle('hidden', tab !== 'saved');
  els.panelTrips.classList.toggle('hidden', tab !== 'trips');

  if (tab === 'offline') {
    refreshStorageStats();
    renderRegionsList();
  } else if (tab === 'saved') {
    renderSavedPlacesList();
  } else if (tab === 'trips') {
    renderTripsList();
  }
}

function updateOfflineUiState() {
  const effectiveOffline = state.offlineMode || !navigator.onLine;
  els.btnToggleOffline.classList.toggle('offline', effectiveOffline);
  els.btnToggleOffline.classList.toggle('online', !effectiveOffline);
  els.offlineStatusText.textContent = !navigator.onLine
    ? 'Offline (No Net)'
    : state.offlineMode
    ? 'Offline Mode'
    : 'Online';

  tileLayer?.setOfflineMode(state.offlineMode);
  renderOfflineVectorRoads();
}

function updateSimButtonsUi() {
  const sim = gpsEngine.isSimulating();
  els.btnSimGps.classList.toggle('active', sim);
  els.btnSimGpsLabel.textContent = sim ? 'Stop Sim' : 'Sim GPS';
  els.btnNavSimToggle.textContent = sim ? 'Pause Sim' : 'Simulate';
}

// ============================================================================
// Event Bindings
// ============================================================================

function bindEvents() {
  let searchDebounce = null;
  els.searchInput.addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => handleSearchInput(e.target.value), 100);
  });

  els.searchInput.addEventListener('focus', () => {
    handleSearchInput(els.searchInput.value);
  });

  els.btnClearSearch.addEventListener('click', () => {
    els.searchInput.value = '';
    els.btnClearSearch.classList.add('hidden');
    hideSearchDropdown();
    hidePlaceCard();
  });

  document.addEventListener('click', (e) => {
    if (!els.topSearchCluster.contains(e.target)) {
      hideSearchDropdown();
    }
  });

  els.categoryChips.querySelectorAll('.chip-btn').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const cat = chip.dataset.category;
      state.activeCategory = state.activeCategory === cat ? null : cat;
      els.categoryChips.querySelectorAll('.chip-btn').forEach((c) => {
        c.classList.toggle('active', c.dataset.category === state.activeCategory);
      });
      await renderPoiMarkers();
      if (state.activeCategory) {
        showToast(`Showing offline ${chip.textContent} places`);
      }
    });
  });

  els.btnToggleOffline.addEventListener('click', async () => {
    state.offlineMode = !state.offlineMode;
    await setSetting('offlineMode', state.offlineMode);
    updateOfflineUiState();
    showToast(
      state.offlineMode
        ? 'Offline Mode ON — using cached tiles, local POIs & offline A* routing'
        : 'Online Mode restored — live tiles & OSRM routing enabled'
    );
    if (state.routeDest && !els.directionsPanel.classList.contains('hidden')) {
      calculateAndDisplayRoute();
    }
  });

  window.addEventListener('online', () => {
    updateOfflineUiState();
    showToast('Back online');
  });
  window.addEventListener('offline', () => {
    updateOfflineUiState();
    showToast('Connection lost — switched to offline maps & routing');
  });

  els.btnOpenMenu.addEventListener('click', () => openDrawer('offline'));
  els.btnQuickOfflineMaps.addEventListener('click', () => openDrawer('offline'));
  els.btnCloseDrawer.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);

  document.querySelectorAll('.drawer-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => switchDrawerTab(tabBtn.dataset.tab));
  });

  document.querySelectorAll('.subfilter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.savedDrawerFilter = btn.dataset.savedFilter;
      document.querySelectorAll('.subfilter-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderSavedPlacesList();
    });
  });

  els.btnSelectOfflineArea.addEventListener('click', enterDownloadAreaMode);
  els.btnClearAutocache.addEventListener('click', async () => {
    const removed = await clearAutoCachedTiles();
    clearMemoryTileCache();
    await refreshStorageStats();
    showToast(`Cleared ${removed} auto-cached tiles (saved regions kept)`);
  });

  els.btnCancelAreaSelect.addEventListener('click', exitDownloadAreaMode);
  els.selectRegionDetail.addEventListener('change', updateDownloadAreaEstimate);
  els.btnStartDownload.addEventListener('click', runRegionDownload);
  els.btnAbortDownload.addEventListener('click', () => {
    state.downloadAbortController?.abort();
  });

  els.btnDrawerRecord.addEventListener('click', () => {
    closeDrawer();
    if (!state.recording.active) {
      startTripRecording();
      if (!gpsEngine.isSimulating() && gpsEngine.status !== 'locked') {
        gpsEngine.startSimulation({ speedKmh: 34, loop: true });
        updateSimButtonsUi();
      }
    }
  });

  els.inputImportGpx.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const trip = parseGPX(text, file.name);
      await saveTrip(trip);
      await renderTripsList();
      displaySavedTripOnMap(trip);
      showToast(`Imported GPX: ${trip.name} (${formatDistance(trip.distanceMeters)})`);
    } catch (err) {
      showToast(`Could not import GPX: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  els.btnZoomIn.addEventListener('click', () => map.zoomIn());
  els.btnZoomOut.addEventListener('click', () => map.zoomOut());

  els.btnRecenter.addEventListener('click', () => {
    state.followGps = true;
    els.btnRecenter.classList.add('following');
    if (!gpsEngine.isSimulating() && !gpsEngine.hasRealFix) {
      locationPromptDismissed = false;
      gpsEngine.requestLocation({ highAccuracy: true, userInitiated: true });
      showToast('Requesting your live GPS location...');
      return;
    }
    const pt = getCurrentLocationPoint();
    map.flyTo([pt.lat, pt.lng], Math.max(15, map.getZoom()), { duration: 0.5 });
  });

  // Location Permission Modal & Compact GPS Retry Pill
  els.btnAllowLocation.addEventListener('click', () => {
    locationPromptDismissed = false;
    hideLocationPrompt({ showRetryPill: false });
    showToast('Requesting GPS location...');
    gpsEngine.requestLocation({ highAccuracy: true, userInitiated: true });
  });

  els.btnDismissLocation.addEventListener('click', () => {
    locationPromptDismissed = true;
    hideLocationPrompt({ showRetryPill: true });
  });

  els.btnGpsBannerPill.addEventListener('click', () => {
    locationPromptDismissed = false;
    const mode =
      gpsEngine.lastErrorCode === 1
        ? 'denied'
        : gpsEngine.lastErrorCode === 2
        ? 'unavailable'
        : 'prompt';
    showLocationPrompt(mode);
  });

  // Automatically re-check GPS when user turns Location ON in phone settings and returns
  const handleAppForeground = () => {
    if (document.visibilityState === 'hidden') return;
    if (!gpsEngine.hasRealFix && !gpsEngine.isSimulating()) {
      gpsEngine.inspectPermission().then((perm) => {
        if (perm !== 'denied' && perm !== 'unsupported') {
          gpsEngine.requestLocation({ highAccuracy: true, userInitiated: false });
        }
      });
    }
  };
  document.addEventListener('visibilitychange', handleAppForeground);
  window.addEventListener('focus', handleAppForeground);

  els.btnSimGps.addEventListener('click', () => {
    if (gpsEngine.isSimulating()) {
      gpsEngine.stopSimulation();
      gpsEngine.startRealGPS();
      showToast('GPS Simulator stopped');
    } else {
      clearTimeout(startupPromptTimer);
      hideLocationPrompt({ showRetryPill: false });
      state.followGps = true;
      els.btnRecenter.classList.add('following');
      gpsEngine.startSimulation({
        path: state.activeRoute?.coordinates || null,
        speedKmh: 36,
        loop: !state.activeRoute,
      });
      showToast('Simulating smooth 60fps GPS movement (36 km/h)');
    }
    updateSimButtonsUi();
  });

  els.btnToggleRecord.addEventListener('click', () => {
    if (state.recording.active) {
      stopAndSaveRecording();
    } else {
      startTripRecording();
    }
  });

  els.btnRecPause.addEventListener('click', togglePauseRecording);
  els.btnRecStop.addEventListener('click', stopAndSaveRecording);

  els.btnClosePlace.addEventListener('click', hidePlaceCard);

  els.btnPlaceDirections.addEventListener('click', () => {
    if (state.selectedPlace) {
      openDirectionsPanel(state.selectedPlace);
    }
  });

  els.btnPlaceCopy.addEventListener('click', async () => {
    if (!state.selectedPlace) return;
    const text = formatCoords(state.selectedPlace.lat, state.selectedPlace.lng);
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${text}`);
    } catch {
      showToast(text);
    }
  });

  els.btnPlaceSave.addEventListener('click', () => {
    if (!state.selectedPlace) return;
    const p = state.selectedPlace;
    els.inputPinName.value = p.isDropped ? '' : p.name;
    els.inputPinCategory.value = p.isSaved ? 'saved' : p.category || 'saved';
    els.inputPinNotes.value = p.notes || '';
    els.placeSaveForm.classList.toggle('hidden');
    els.inputPinName.focus();
  });

  els.btnCancelSavePin.addEventListener('click', () => {
    els.placeSaveForm.classList.add('hidden');
  });

  els.btnConfirmSavePin.addEventListener('click', async () => {
    if (!state.selectedPlace) return;
    const p = state.selectedPlace;
    const updated = {
      ...p,
      id: p.id || `pin-${Date.now()}`,
      name: els.inputPinName.value.trim() || p.name || 'Saved Pin',
      category: els.inputPinCategory.value || 'saved',
      notes: els.inputPinNotes.value.trim(),
      isSaved: true,
      isDropped: false,
      createdAt: p.createdAt || Date.now(),
    };
    await savePlace(updated);
    await renderPoiMarkers();
    showPlaceCard(updated);
    showToast(`Saved "${updated.name}" offline`);
  });

  els.btnOpenDirections.addEventListener('click', () => openDirectionsPanel(state.selectedPlace));
  els.btnCloseDirections.addEventListener('click', closeDirectionsPanel);

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.routeMode = tab.dataset.mode;
      document.querySelectorAll('.mode-tab').forEach((t) => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', String(t === tab));
      });
      if (state.routeDest) calculateAndDisplayRoute();
    });
  });

  bindRouteInputAutocomplete(els.routeOriginInput, 'origin');
  bindRouteInputAutocomplete(els.routeDestInput, 'dest');

  els.btnSwapRoute.addEventListener('click', () => {
    const currentOrigin = state.routeOrigin || {
      ...getCurrentLocationPoint(),
      name: 'Your GPS location',
    };
    const currentDest = state.routeDest;
    if (!currentDest) return;
    state.routeOrigin = currentDest;
    state.routeDest = currentOrigin;
    els.routeOriginInput.value = state.routeOrigin.name;
    els.routeDestInput.value = state.routeDest.name;
    calculateAndDisplayRoute();
  });

  els.btnStartNav.addEventListener('click', () => startActiveNavigation({ simulate: false }));
  els.btnStartNavSim.addEventListener('click', () => startActiveNavigation({ simulate: true }));

  els.btnExitNav.addEventListener('click', exitActiveNavigation);

  els.btnNavVoice.addEventListener('click', async () => {
    state.voiceEnabled = !state.voiceEnabled;
    await setSetting('voiceEnabled', state.voiceEnabled);
    els.btnNavVoice.classList.toggle('muted', !state.voiceEnabled);
    showToast(state.voiceEnabled ? 'Voice guidance enabled' : 'Voice guidance muted');
  });

  els.btnNavSimToggle.addEventListener('click', () => {
    if (gpsEngine.isSimulating()) {
      gpsEngine.stopSimulation();
    } else if (state.activeRoute) {
      const simSpeed = state.routeMode === 'walking' ? 12 : state.routeMode === 'cycling' ? 24 : 45;
      gpsEngine.startSimulation({
        path: state.activeRoute.coordinates,
        speedKmh: simSpeed,
        loop: false,
        onFinish: () => {
          showToast(`Arrived at ${state.activeRoute?.destination?.name || 'destination'}!`);
          updateSimButtonsUi();
        },
      });
    }
    updateSimButtonsUi();
  });
}

function bindRouteInputAutocomplete(inputEl, targetField) {
  let timer = null;
  const runLookup = async () => {
    const q = inputEl.value.trim();
    const hits = await searchPlaces(q === 'Your GPS location' ? '' : q, getCurrentLocationPoint(), {
      offlineMode: state.offlineMode,
    });

    const rows = [];
    if (targetField === 'origin') {
      rows.push({
        isMyLocation: true,
        name: 'Your GPS location',
        address: 'Live GPS position',
      });
    }
    rows.push(...hits.slice(0, 6));

    els.routeAutocomplete.innerHTML = rows
      .map(
        (item, idx) => `
        <button class="search-item" data-ridx="${idx}">
          <span class="search-item-icon" style="background:#E8F0FE;color:#1A73E8">
            ${categoryBadgeSvg(item.isMyLocation ? 'landmark' : item.category, 15)}
          </span>
          <span class="search-item-body">
            <div class="search-item-title">${escapeHtml(item.name)}</div>
            <div class="search-item-sub">${escapeHtml(item.address || '')}</div>
          </span>
        </button>
      `
      )
      .join('');

    els.routeAutocomplete.classList.remove('hidden');
    els.routeAutocomplete.querySelectorAll('.search-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const chosen = rows[Number(btn.dataset.ridx)];
        els.routeAutocomplete.classList.add('hidden');
        if (!chosen) return;
        if (chosen.source === 'online') await cacheSearchResult(chosen);

        if (targetField === 'origin') {
          state.routeOrigin = chosen.isMyLocation ? null : chosen;
          els.routeOriginInput.value = chosen.name;
        } else {
          state.routeDest = chosen;
          els.routeDestInput.value = chosen.name;
        }
        if (state.routeDest) {
          calculateAndDisplayRoute();
        }
      });
    });
  };

  inputEl.addEventListener('focus', runLookup);
  inputEl.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(runLookup, 100);
  });
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// PWA Service Worker Registration
// ============================================================================

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

initApp();
