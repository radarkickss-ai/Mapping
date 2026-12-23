'use client';
import type * as maplibregl from 'maplibre-gl';

/**
 * Nachtkaart beter leesbaar maken: in de standaard donkere stijl zijn wegen bijna zwart (#181818)
 * en straatnamen donkergrijs. Hier krijgen wegen lichtere grijstinten (grote wegen lichter dan straatjes)
 * en straatnamen een heldere kleur met zwarte rand — goed te zien, zonder fel te zijn in het donker.
 */
const LINES: Record<string, string> = {
  highway_path: '#34373d',
  highway_minor: '#3f434b',
  highway_major_casing: '#23262b',
  highway_major_inner: '#5a5f69',
  highway_major_subtle: '#4a4e56',
  highway_motorway_casing: '#23262b',
  highway_motorway_inner: '#6e7480',
  highway_motorway_subtle: '#4a4e56',
  road_pier: '#2a2c30',
};
const LABELS: Record<string, string> = {
  highway_name_other: '#c9ced8',
  highway_name_motorway: '#dde1e8',
};

/** 3D-gebouwen in de nachtkaart (de dagkaart heeft ze al), zoals Apple Kaarten: helpt het juiste blok te herkennen. */
export function addNightBuildings3d(m: maplibregl.Map, beforeId?: string) {
  if (m.getLayer('building-3d') || !m.getSource('openmaptiles')) return;
  m.addLayer(
    {
      id: 'building-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      filter: ['!', ['has', 'hide_3d']],
      paint: {
        'fill-extrusion-base': ['get', 'render_min_height'],
        'fill-extrusion-height': ['get', 'render_height'],
        'fill-extrusion-color': '#2a2d33',
        'fill-extrusion-opacity': 0.85,
      },
    },
    beforeId,
  );
}

export function brightenDarkRoads(m: maplibregl.Map) {
  for (const [id, color] of Object.entries(LINES)) if (m.getLayer(id)) m.setPaintProperty(id, 'line-color', color);
  for (const [id, color] of Object.entries(LABELS)) {
    if (!m.getLayer(id)) continue;
    m.setPaintProperty(id, 'text-color', color);
    m.setPaintProperty(id, 'text-halo-color', 'rgba(0,0,0,0.9)');
    m.setPaintProperty(id, 'text-halo-width', 1.6);
  }
  // Gebouwen net zichtbaar: helpt bij het vinden van het juiste huis.
  if (m.getLayer('building')) {
    m.setPaintProperty('building', 'fill-color', '#17191d');
    m.setPaintProperty('building', 'fill-outline-color', '#2c2f35');
  }
  // Straatjes iets breder, zodat ze ook schuin (3D) goed zichtbaar zijn.
  if (m.getLayer('highway_minor')) m.setPaintProperty('highway_minor', 'line-width', ['interpolate', ['exponential', 1.55], ['zoom'], 13, 2, 20, 22]);
}
