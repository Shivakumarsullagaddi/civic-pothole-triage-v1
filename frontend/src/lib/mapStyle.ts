import type { StyleSpecification } from 'maplibre-gl'

export const BENGALURU = { longitude: 77.5946, latitude: 12.9716, zoom: 11 }

// OpenStreetMap raster tiles: free, no key.
export const OSM_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.35 } }],
}
