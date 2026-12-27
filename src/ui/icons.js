/**
 * Crisp inline SVG icons for Google-Maps-style controls, POI categories, and turn maneuvers.
 */

export function maneuverIconSvg(modifier = 'straight', size = 32) {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"`;
  switch (modifier) {
    case 'left':
      return `<svg ${s}><path d="M16 20V11a2 2 0 0 0-2-2H5"/><polyline points="9 5 5 9 9 13"/></svg>`;
    case 'slight-left':
      return `<svg ${s}><path d="M14 20v-7.5L7.5 6"/><polyline points="12 6 7.5 6 7.5 10.5"/></svg>`;
    case 'sharp-left':
      return `<svg ${s}><path d="M16 20V8l-9 9"/><polyline points="7 12 7 17 12 17"/></svg>`;
    case 'right':
      return `<svg ${s}><path d="M8 20V11a2 2 0 0 1 2-2h9"/><polyline points="15 5 19 9 15 13"/></svg>`;
    case 'slight-right':
      return `<svg ${s}><path d="M10 20v-7.5L16.5 6"/><polyline points="12 6 16.5 6 16.5 10.5"/></svg>`;
    case 'sharp-right':
      return `<svg ${s}><path d="M8 20V8l9 9"/><polyline points="17 12 17 17 12 17"/></svg>`;
    case 'uturn':
      return `<svg ${s}><path d="M17 20V9a4 4 0 0 0-8 0v8"/><polyline points="5 13 9 17 13 13"/></svg>`;
    case 'roundabout':
      return `<svg ${s}><circle cx="12" cy="11" r="4"/><path d="M12 20v-5"/><path d="M12 7V4"/><polyline points="9 6 12 3 15 6"/></svg>`;
    case 'arrive':
      return `<svg ${s}><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
    case 'depart':
    case 'straight':
    default:
      return `<svg ${s}><path d="M12 20V5"/><polyline points="7 10 12 5 17 10"/></svg>`;
  }
}

export const CATEGORY_META = {
  saved: { label: 'Saved', color: '#E37400', bg: '#FEF7E0' },
  landmark: { label: 'Landmark', color: '#1A73E8', bg: '#E8F0FE' },
  food: { label: 'Food & Mall', color: '#D93025', bg: '#FCE8E6' },
  gas: { label: 'Gas', color: '#188038', bg: '#E6F4EA' },
  hospital: { label: 'Hospital', color: '#C5221F', bg: '#FCE8E6' },
  transit: { label: 'Transit', color: '#1967D2', bg: '#E8F0FE' },
  parking: { label: 'Parking', color: '#5F6368', bg: '#F1F3F4' },
  custom: { label: 'Pin', color: '#EA4335', bg: '#FCE8E6' },
};

export function categoryBadgeSvg(category = 'landmark', size = 15) {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"`;
  switch (category) {
    case 'saved':
      return `<svg ${s}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    case 'gas':
      return `<svg ${s}><path d="M3 22V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16"/><path d="M3 12h11"/><path d="M14 10h2a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2v0a1 1 0 0 0 1-1V9.5L18.5 7"/><path d="M2 22h13"/></svg>`;
    case 'food':
      return `<svg ${s}><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>`;
    case 'hospital':
      return `<svg ${s}><path d="M12 6v12"/><path d="M6 12h12"/><rect x="3" y="3" width="18" height="18" rx="3"/></svg>`;
    case 'transit':
      return `<svg ${s}><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16"/><path d="M12 3v8"/><circle cx="8" cy="15" r="1"/><circle cx="16" cy="15" r="1"/><path d="m8 18-2 3"/><path d="m16 18 2 3"/></svg>`;
    case 'parking':
      return `<svg ${s}><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/></svg>`;
    case 'custom':
    case 'landmark':
    default:
      return `<svg ${s}><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
  }
}
