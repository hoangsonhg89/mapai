import type * as maplibregl from 'maplibre-gl';
import type {BasemapStyle} from '../types';

export const DEFAULT_GOONG_MAP_TILES_KEY = 'p1hN6PkqSDZ2NxdHNrRfViG9vqOWbzhYOCnPBos0';
export const GOONG_KEY_STORAGE_KEY = 'dongvan_goong_map_tiles_key_v1';

export function loadGoongApiKey(): string {
  try {
    const saved = localStorage.getItem(GOONG_KEY_STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved.trim();
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_GOONG_MAP_TILES_KEY;
}

export function saveGoongApiKey(apiKey: string): string {
  const cleaned = apiKey.trim() || DEFAULT_GOONG_MAP_TILES_KEY;
  try {
    localStorage.setItem(GOONG_KEY_STORAGE_KEY, cleaned);
  } catch {
    // ignore storage quota errors
  }
  return cleaned;
}

export function getGoongStyleUrl(basemap: BasemapStyle, goongKey: string): string {
  const encodedKey = encodeURIComponent(goongKey.trim());
  if (basemap === 'satellite') {
    return `https://tiles.goong.io/assets/goong_satellite.json?api_key=${encodedKey}`;
  }
  return `https://tiles.goong.io/assets/goong_map_web.json?api_key=${encodedKey}`;
}

/**
 * Safe built-in fallback basemap (Esri Satellite / OpenStreetMap + OpenTopoMap)
 * used automatically if the Goong Map Tiles Key is invalid, expired, or over quota.
 */
export function createFallbackMapStyle(basemap: BasemapStyle): maplibregl.StyleSpecification {
  if (basemap === 'satellite') {
    return {
      version: 8,
      sources: {
        'esri-satellite': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 17,
          attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
        },
        'esri-labels': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 17,
        },
      },
      layers: [
        {
          id: 'layer-fallback-satellite',
          type: 'raster',
          source: 'esri-satellite',
          paint: {
            'raster-brightness-max': 0.94,
            'raster-contrast': 0.08,
            'raster-saturation': -0.05,
          },
        },
        {
          id: 'layer-fallback-satellite-labels',
          type: 'raster',
          source: 'esri-labels',
          paint: {'raster-opacity': 0.72},
        },
      ],
    };
  }

  return {
    version: 8,
    sources: {
      'osm-standard': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'layer-fallback-street',
        type: 'raster',
        source: 'osm-standard',
      },
    ],
  };
}

export interface ResolvedMapStyleResult {
  style: maplibregl.StyleSpecification;
  usingFallback: boolean;
  reason?: 'missing_key' | 'invalid_key' | 'quota' | 'network';
}

/**
 * Loads the official Goong Maps style JSON and validates it before handing to MapLibre.
 * Automatically falls back to the built-in raster style on invalid key, quota limit, or network failure.
 */
export async function resolveGoongOrFallbackStyle(
  basemap: BasemapStyle,
  goongKey: string,
  externalSignal?: AbortSignal
): Promise<ResolvedMapStyleResult> {
  const trimmedKey = goongKey.trim();
  if (!trimmedKey) {
    return {
      style: createFallbackMapStyle(basemap),
      usingFallback: true,
      reason: 'missing_key',
    };
  }

  const styleUrl = getGoongStyleUrl(basemap, trimmedKey);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6500);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, {once: true});

  try {
    const res = await fetch(styleUrl, {signal: controller.signal});
    if (!res.ok) {
      return {
        style: createFallbackMapStyle(basemap),
        usingFallback: true,
        reason: res.status === 429 ? 'quota' : 'invalid_key',
      };
    }

    const json = (await res.json()) as Partial<maplibregl.StyleSpecification> & {
      error?: {code?: string; message?: string};
    };

    if (json?.error || json?.version !== 8 || !Array.isArray(json?.layers)) {
      return {
        style: createFallbackMapStyle(basemap),
        usingFallback: true,
        reason: 'invalid_key',
      };
    }

    return {
      style: json as maplibregl.StyleSpecification,
      usingFallback: false,
    };
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err;
    }
    return {
      style: createFallbackMapStyle(basemap),
      usingFallback: true,
      reason: 'network',
    };
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
