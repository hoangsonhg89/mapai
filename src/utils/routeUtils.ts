import type {DongVanLocation, RouteData} from '../types';

/**
 * Compute great-circle distance in kilometers between two [lng, lat] points.
 */
export function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Compute initial compass bearing (degrees 0-360) from point A to point B.
 */
export function computeBearing(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLng = toRad(b[0] - a[0]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Precompute cumulative distances along a polyline for smooth constant-speed animation.
 */
export function buildCumulativeDistances(coords: [number, number][]): {
  cumDist: number[];
  totalDist: number;
} {
  const cumDist: number[] = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1], coords[i]);
    cumDist.push(total);
  }
  return {cumDist, totalDist: total || 0.001};
}

/**
 * Slice a polyline up to progress [0..1] and return the sliced coordinates,
 * current head coordinate, and current heading bearing.
 */
export function sliceRouteAtProgress(
  coords: [number, number][],
  cumDist: number[],
  totalDist: number,
  progress: number
): {
  sliced: [number, number][];
  head: [number, number];
  bearing: number;
} {
  if (coords.length < 2) {
    const pt = coords[0] ?? [105.3627, 23.2768];
    return {sliced: [pt], head: pt, bearing: 0};
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const targetDist = clamped * totalDist;

  if (clamped <= 0) {
    return {
      sliced: [coords[0], coords[0]],
      head: coords[0],
      bearing: computeBearing(coords[0], coords[1]),
    };
  }

  if (clamped >= 1) {
    const last = coords[coords.length - 1];
    const prev = coords[coords.length - 2];
    return {
      sliced: coords,
      head: last,
      bearing: computeBearing(prev, last),
    };
  }

  let lo = 0;
  let hi = cumDist.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumDist[mid] <= targetDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const segStartDist = cumDist[lo];
  const segEndDist = cumDist[lo + 1];
  const segLen = segEndDist - segStartDist || 1e-9;
  const frac = Math.max(0, Math.min(1, (targetDist - segStartDist) / segLen));

  const a = coords[lo];
  const b = coords[lo + 1];
  const head: [number, number] = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
  const sliced = coords.slice(0, lo + 1);
  sliced.push(head);

  return {
    sliced,
    head,
    bearing: computeBearing(a, b),
  };
}

/**
 * Find the normalized progress [0..1] along the route closest to each stop location.
 */
export function computeStopProgressMarks(
  stopIds: string[],
  locationsById: Record<string, DongVanLocation>,
  coords: [number, number][],
  cumDist: number[],
  totalDist: number
): Array<{landmarkId: string; progress: number}> {
  return stopIds.map((landmarkId, idx) => {
    if (idx === 0) return {landmarkId, progress: 0.02};
    if (idx === stopIds.length - 1) return {landmarkId, progress: 0.96};

    const lm = locationsById[landmarkId];
    if (!lm) return {landmarkId, progress: idx / Math.max(1, stopIds.length - 1)};

    let bestIdx = 0;
    let bestDist = Infinity;
    const stopCoord: [number, number] = [lm.lng, lm.lat];
    for (let i = 0; i < coords.length; i++) {
      const d = haversineKm(coords[i], stopCoord);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return {
      landmarkId,
      progress: Math.max(0.08, Math.min(0.92, cumDist[bestIdx] / totalDist)),
    };
  });
}

/**
 * Build a direct Google Maps Directions URL for tourists to scan via QR code.
 * Supports both default and user-added custom locations!
 */
export function buildGoogleMapsDirectionsUrl(
  stopIds: string[],
  locationsById: Record<string, DongVanLocation>
): string {
  const validStops = stopIds.map((id) => locationsById[id]).filter(Boolean);
  if (validStops.length === 0) {
    return 'https://www.google.com/maps/search/?api=1&query=23.2768,105.3627';
  }
  if (validStops.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${validStops[0].lat},${validStops[0].lng}`;
  }

  const origin = validStops[0];
  const dest = validStops[validStops.length - 1];
  const waypoints = validStops.slice(1, -1);

  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat},${origin.lng}`,
    destination: `${dest.lat},${dest.lng}`,
    travelmode: 'driving',
  });

  if (waypoints.length > 0) {
    params.set('waypoints', waypoints.map((w) => `${w.lat},${w.lng}`).join('|'));
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Format duration minutes neatly in Vietnamese or English.
 */
export function formatDuration(minutes: number, isEnglish: boolean): string {
  if (minutes < 60) {
    return isEnglish ? `${minutes} min` : `${minutes} phút`;
  }
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (mins === 0) {
    return isEnglish ? `${hrs} hr` : `${hrs} giờ`;
  }
  return isEnglish ? `${hrs}h ${mins}m` : `${hrs}g ${mins}p`;
}

const CLIENT_ROUTE_CACHE_MAX = 60;
const clientRouteCache = new Map<string, RouteData>();

function buildRouteCacheKey(stopCoords: [number, number][]): string {
  return stopCoords
    .map(([lng, lat]) => `${Number(lng).toFixed(5)},${Number(lat).toFixed(5)}`)
    .join(';');
}

function storeClientRouteCache(key: string, data: RouteData): void {
  if (clientRouteCache.size >= CLIENT_ROUTE_CACHE_MAX) {
    const oldestKey = clientRouteCache.keys().next().value;
    if (oldestKey) clientRouteCache.delete(oldestKey);
  }
  clientRouteCache.set(key, data);
}

/**
 * Fetch real mountain road route from backend OSRM proxy using exact coordinates
 * (with 0ms client-side memory cache by origin-destination coordinate pairs),
 * and an offline curved fallback.
 */
export async function fetchDongVanRoute(
  stopIds: string[],
  locationsById: Record<string, DongVanLocation>
): Promise<RouteData> {
  const validStops = stopIds
    .map((id) => locationsById[id])
    .filter((loc): loc is DongVanLocation => Boolean(loc));

  if (validStops.length < 2) {
    throw new Error('Need at least 2 valid locations for routing');
  }

  const validIds = validStops.map((s) => s.id);
  const stopCoords: [number, number][] = validStops.map((s) => [s.lng, s.lat]);
  const cacheKey = buildRouteCacheKey(stopCoords);

  // Instant 0ms cache hit for previously computed OSRM routes
  const cached = clientRouteCache.get(cacheKey);
  if (cached) {
    return {
      ...cached,
      stopIds: validIds,
      stopCoords,
    };
  }

  const coordsParam = stopCoords.map(([lng, lat]) => `${lng},${lat}`).join(';');

  try {
    const res = await fetch(
      `/api/route?coords=${encodeURIComponent(coordsParam)}&stops=${encodeURIComponent(validIds.join(','))}`
    );
    if (!res.ok) throw new Error(`Route HTTP ${res.status}`);
    const data = (await res.json()) as Partial<RouteData>;
    if (Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
      const routePayload: RouteData = {
        stopIds: validIds,
        stopCoords,
        coordinates: data.coordinates,
        distanceKm: Number(data.distanceKm || 0),
        durationMinCar: Number(data.durationMinCar || 15),
        durationMinMotorbike: Number(data.durationMinMotorbike || 18),
        source: data.source === 'osrm' ? 'osrm' : 'fallback-curve',
      };
      // Only cache true OSRM routes so transient network fallbacks can retry later
      if (routePayload.source === 'osrm') {
        storeClientRouteCache(cacheKey, routePayload);
      }
      return routePayload;
    }
    throw new Error('Invalid route payload');
  } catch {
    // Client-side offline smooth mountain-curve fallback
    const coords: [number, number][] = [];
    let straightKm = 0;

    for (let s = 0; s < stopCoords.length - 1; s++) {
      const start = stopCoords[s];
      const end = stopCoords[s + 1];
      straightKm += haversineKm(start, end);
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const len = Math.hypot(dx, dy) || 0.001;
      const nx = -dy / len;
      const ny = dx / len;
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        if (s > 0 && i === 0) continue;
        const t = i / steps;
        const env = Math.sin(Math.PI * t);
        const off = env * Math.sin(Math.PI * 2.5 * t) * Math.min(len * 0.12, 0.012);
        coords.push([start[0] + dx * t + nx * off, start[1] + dy * t + ny * off]);
      }
    }

    const distanceKm = Number((straightKm * 1.42).toFixed(1));
    return {
      stopIds: validIds,
      stopCoords,
      coordinates: coords,
      distanceKm,
      durationMinCar: Math.max(8, Math.round((distanceKm / 30) * 60)),
      durationMinMotorbike: Math.max(10, Math.round((distanceKm / 26) * 60)),
      source: 'fallback-curve',
    };
  }
}
