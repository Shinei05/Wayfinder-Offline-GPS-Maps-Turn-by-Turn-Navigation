# Wayfinder — Offline GPS Maps & Turn-by-Turn Navigation

*Navigate anywhere, even with zero signal.*

**Wayfinder** is a lightweight, installable Progressive Web App (PWA) designed to bring a Google Maps-style navigation experience anywhere—online or completely offline. Built for smooth 60fps real-time GPS tracking on mobile and desktop browsers, Wayfinder lets you download street map areas in advance, search saved places and local points of interest without internet, record GPS trips as GPX tracks, and follow turn-by-turn street directions with voice guidance even when cellular data drops out.

Whether you're commuting through dead zones, traveling abroad without roaming data, or exploring areas with unreliable coverage, Wayfinder keeps your maps, saved pins, and routes stored locally on your device for instant, zero-stutter access.

---

## Key Features

- **Real-Time 60fps GPS Tracking:** Frame-locked `requestAnimationFrame` tracking with a live pulsing location dot, smooth shortest-arc rotating heading cone, accuracy halo, auto-follow camera, live speed (`km/h`), compass bearing, and coordinates—plus a built-in GPS simulator for testing routes on desktop.
- **Downloadable Offline Map Regions:** Frame any area on the map, choose your street detail level (`z12–z16`), preview tile count and storage size, and cache street tiles—plus local road networks and POIs via Overpass API—directly into IndexedDB. Viewed tiles are also cached automatically as you browse.
- **Online & Offline Turn-by-Turn Navigation:** Supports **Drive**, **Bike**, and **Walk** modes with live street routing online (OSRM) and a binary-heap **client-side A\* street router** offline over cached road graphs (with direct compass bearing fallback outside downloaded areas), complete with an active turn-by-turn HUD, live ETA, and offline Web Speech API voice guidance.
- **Saved Places, Custom Pins & Offline Search:** Sub-millisecond offline search across saved places, cached POIs, and direct GPS coordinates (`lat, lng`), category quick-filter chips (`Saved`, `Food`, `Gas`, `Hospitals`, `Transit`, `Parking`), and tap-anywhere pin dropping with custom labels and notes.
- **Trip Recording & GPX Support:** Record live GPS breadcrumb trails with stopwatch, distance, average/max speed, and pause/resume controls; export standard `.gpx` 1.1 files or import existing `.gpx` tracks to view offline.
- **Installable Offline-First PWA:** Ships with a Web App Manifest and Service Worker that caches the full application shell for zero-network launches on Android and iOS.

---

## Tech Stack & Performance Architecture

- **Frontend:** Vite, Vanilla ES6 JavaScript, Vanilla CSS, Leaflet (shared Canvas vector renderer)
- **Offline Storage:** IndexedDB (`tiles`, `regions`, `places`, `trips`, `routes`, `roadGraphs`, `settings`) with in-memory LRU tile caching, atomic single-transaction tile writes, and read-through RAM caches
- **Routing & Geocoding:** OSRM (online) + Binary-Heap A\* over cached street graphs (offline) + Overpass API (region road/POI downloader) + Nominatim (optional online geocoding with auto-cache)
- **Device APIs:** HTML5 Geolocation API (`watchPosition` with 60fps glide interpolation), Web Speech API (offline voice guidance), Service Worker API

---

## Running Locally

```bash
npm install
npm run dev
```

Build the production bundle:

```bash
npm run build
npm run preview
```

---

## Installing on Your Phone (GitHub Pages)

This repository includes an automatic GitHub Pages workflow (`.github/workflows/deploy.yml`).

1. On GitHub, open **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Once the workflow finishes, open the HTTPS URL on your phone:
   - **Android (Chrome):** Menu (`⋮`) → **Install app / Add to Home screen**
   - **iPhone (Safari):** **Share** → **Add to Home Screen**
