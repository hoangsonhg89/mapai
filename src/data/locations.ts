import type {DongVanLocation, KioskOriginConfig} from '../types';

export const USER_ORIGIN_ID = 'user-current-location';
export const FALLBACK_ORIGIN_ID = 'dong-van-town-center';
export const CUSTOM_LOCATIONS_STORAGE_KEY = 'dongvan_custom_locations_v1';
export const COORD_OVERRIDES_STORAGE_KEY = 'dongvan_coord_overrides_v1';
export const KIOSK_ORIGIN_STORAGE_KEY = 'dongvan_kiosk_origin_v1';

export function isVirtualOriginId(id: string): boolean {
  return id === USER_ORIGIN_ID || id === FALLBACK_ORIGIN_ID;
}

export type CoordOverrideMap = Record<string, {lat: number; lng: number}>;

export function loadKioskOrigin(): KioskOriginConfig | null {
  try {
    const raw = localStorage.getItem(KIOSK_ORIGIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<KioskOriginConfig>;
    const lat = Number(parsed?.lat);
    const lng = Number(parsed?.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return null;
    }
    return {
      enabled: Boolean(parsed.enabled),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      label: typeof parsed.label === 'string' ? parsed.label : undefined,
    };
  } catch {
    return null;
  }
}

export function saveKioskOrigin(config: KioskOriginConfig | null): void {
  try {
    if (!config) {
      localStorage.removeItem(KIOSK_ORIGIN_STORAGE_KEY);
    } else {
      localStorage.setItem(KIOSK_ORIGIN_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore storage quota errors
  }
}

export const DONG_VAN_OVERVIEW = {
  center: [105.335, 23.272] as [number, number],
  zoom: 11.2,
  pitch: 50,
  bearing: -14,
};

/**
 * Intentionally empty: all map, settings, and AI locations come strictly from
 * 1) Firebase Firestore sync and 2) user-added localStorage custom locations.
 */
export const DEFAULT_LOCATIONS: DongVanLocation[] = [];

export const QUICK_PROMPTS = {
  vi: [
    {
      id: 'q-stay-eat',
      label: '⭐ Ngủ ở đâu & ăn gì ngon tại Đồng Văn?',
      query: 'Ở Đồng Văn nên ngủ ở đâu và tối nay ăn gì ngon, đi uống cà phê hay pub ở đâu?',
    },
    {
      id: 'q-lung-cu',
      label: 'Từ Phố cổ đi Cột cờ Lũng Cú',
      query: 'Chỉ đường từ Phố cổ Đồng Văn đi Cột cờ Lũng Cú và gợi ý điểm dừng chân đẹp.',
    },
    {
      id: 'q-ma-pi-leng',
      label: 'Đường ra Đèo Mã Pí Lèng',
      query: 'Đèo Mã Pí Lèng và Sông Nho Quế đi đường nào, lưu ý đường đèo gì?',
    },
    {
      id: 'q-heritage',
      label: 'Lịch trình Dinh Vua Mèo & Nhà của Pao',
      query: 'Gợi ý lịch trình từ Phố cổ Đồng Văn đi Dinh Vua Mèo, Nhà của Pao rồi tới Dốc Thẩm Mã.',
    },
  ],
  en: [
    {
      id: 'q-stay-eat-en',
      label: '⭐ Where to stay, eat & chill in Dong Van?',
      query: 'Where should I stay, eat dinner, and grab coffee or pub drinks in Dong Van tonight?',
    },
    {
      id: 'q-lung-cu-en',
      label: 'Old Quarter to Lung Cu Flagpole',
      query: 'Show me the route from Dong Van Old Quarter to Lung Cu Flagpole with scenic stops.',
    },
    {
      id: 'q-ma-pi-leng-en',
      label: 'Route to Ma Pi Leng Pass',
      query: 'Tell me about Ma Pi Leng Pass and Nho Que River and show how to get there.',
    },
    {
      id: 'q-heritage-en',
      label: 'Vuong Palace, Pao’s House & Tham Ma',
      query: 'Plan a route from Dong Van Old Quarter through Vuong Family Mansion, Pao’s House, and Tham Ma Slope.',
    },
  ],
};

/**
 * Normalize Vietnamese & English text to lowercase ASCII for reliable alias matching.
 */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Create a URL-safe slug ID from a location name.
 */
export function slugifyLocationName(name: string): string {
  const base = normalizeSearchText(name).replace(/\s+/g, '-').slice(0, 42);
  return `${base || 'dia-diem'}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Parse a Google Maps coordinate string like "23.2768, 105.3627" or "23.2768 105.3627".
 */
export function parseLatLngString(input: string): {lat: number; lng: number} | null {
  const cleaned = input.trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/[\s,;]+/).filter(Boolean);
  if (parts.length < 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))};
}

/**
 * Load user-added custom locations from localStorage.
 */
export function loadCustomLocations(): DongVanLocation[] {
  try {
    const raw = localStorage.getItem(CUSTOM_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is DongVanLocation =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.lat === 'number' &&
          typeof item.lng === 'number'
      )
      .map((item) => ({
        ...item,
        aliases: Array.isArray(item.aliases) ? item.aliases.map(String) : [],
        description: String(item.description || ''),
        shortName: item.shortName || item.name,
        category: item.category || 'Địa điểm tự thêm',
        categoryEn: item.categoryEn || 'Custom Location',
        categoryGroup: item.categoryGroup || 'tourism',
        isCustom: true,
      }));
  } catch {
    return [];
  }
}

/**
 * Save user-added custom locations to localStorage.
 */
export function saveCustomLocations(locations: DongVanLocation[]): void {
  try {
    localStorage.setItem(CUSTOM_LOCATIONS_STORAGE_KEY, JSON.stringify(locations));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Load user coordinate fine-tuning overrides for built-in/featured locations.
 */
export function loadCoordOverrides(): CoordOverrideMap {
  try {
    const raw = localStorage.getItem(COORD_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, {lat?: unknown; lng?: unknown}>;
    if (!parsed || typeof parsed !== 'object') return {};
    const valid: CoordOverrideMap = {};
    for (const [id, coord] of Object.entries(parsed)) {
      const lat = Number(coord?.lat);
      const lng = Number(coord?.lng);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        valid[id] = {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))};
      }
    }
    return valid;
  } catch {
    return {};
  }
}

/**
 * Save user coordinate fine-tuning overrides for built-in/featured locations.
 */
export function saveCoordOverrides(overrides: CoordOverrideMap): void {
  try {
    localStorage.setItem(COORD_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Apply saved coordinate overrides to default locations.
 */
export function applyCoordOverrides(
  locations: DongVanLocation[],
  overrides: CoordOverrideMap
): DongVanLocation[] {
  return locations.map((loc) => {
    const ov = overrides[loc.id];
    return ov ? {...loc, lat: ov.lat, lng: ov.lng} : loc;
  });
}

/**
 * Find all locations whose name, English name, or aliases appear in the user's query,
 * ordered by first appearance in the sentence.
 */
export function findMatchingLocationsInQuery(
  query: string,
  locations: DongVanLocation[]
): DongVanLocation[] {
  const normQuery = ` ${normalizeSearchText(query)} `;
  if (normQuery.trim().length < 2) return [];

  const matches: Array<{loc: DongVanLocation; index: number; len: number}> = [];

  for (const loc of locations) {
    const candidates = [loc.name, loc.nameEn || '', loc.shortName || '', ...(loc.aliases || [])]
      .map(normalizeSearchText)
      .filter((c) => c.length >= 2);

    let bestIdx = Infinity;
    let bestLen = 0;

    for (const cand of candidates) {
      const idx = normQuery.indexOf(` ${cand} `);
      if (idx !== -1 && (idx < bestIdx || (idx === bestIdx && cand.length > bestLen))) {
        bestIdx = idx;
        bestLen = cand.length;
      }
    }

    if (bestIdx !== Infinity) {
      matches.push({loc, index: bestIdx, len: bestLen});
    }
  }

  matches.sort((a, b) => a.index - b.index || b.len - a.len);
  return matches.map((m) => m.loc);
}
