import {normalizeSearchText, slugifyLocationName} from '../data/locations';
import type {
  BasemapStyle,
  DongVanLocation,
  FirebaseConfigPatch,
  FirebaseSyncCache,
  GeminiVoiceName,
  LocationCategoryGroup,
  VehicleMode,
} from '../types';

export const DEFAULT_FIRESTORE_CONFIG_URL =
  'https://firestore.googleapis.com/v1/projects/dongvanmap/databases/(default)/documents/config/1fXMz32xGJ7smzaSysla';

export const FIRESTORE_SYNC_CACHE_KEY = 'dongvan_firebase_sync_cache_v1';

interface FirestoreValue {
  stringValue?: string;
  doubleValue?: number | string;
  integerValue?: string | number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  bytesValue?: string;
  referenceValue?: string;
  geoPointValue?: {latitude?: number; longitude?: number};
  arrayValue?: {values?: FirestoreValue[]};
  mapValue?: {fields?: Record<string, FirestoreValue>};
}

interface FirestoreDocumentRaw {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

interface FirestoreCollectionRaw {
  documents?: FirestoreDocumentRaw[];
  nextPageToken?: string;
}

/**
 * Recursively converts a Firestore REST API typed value into a plain JS value.
 */
export function decodeFirestoreValue(value: FirestoreValue | undefined | null): unknown {
  if (!value || typeof value !== 'object') return null;

  if ('stringValue' in value) return String(value.stringValue ?? '');
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return String(value.timestampValue ?? '');
  if ('bytesValue' in value) return String(value.bytesValue ?? '');
  if ('referenceValue' in value) return String(value.referenceValue ?? '');

  if ('geoPointValue' in value && value.geoPointValue) {
    return {
      lat: Number(value.geoPointValue.latitude),
      lng: Number(value.geoPointValue.longitude),
    };
  }

  if ('arrayValue' in value) {
    const arr = value.arrayValue?.values;
    if (!Array.isArray(arr)) return [];
    return arr.map((item) => decodeFirestoreValue(item));
  }

  if ('mapValue' in value) {
    return decodeFirestoreFields(value.mapValue?.fields);
  }

  return null;
}

/**
 * Converts a Firestore REST API `fields` map into a plain JS object.
 */
export function decodeFirestoreFields(
  fields: Record<string, FirestoreValue> | undefined
): Record<string, unknown> {
  if (!fields || typeof fields !== 'object') return {};
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    result[key] = decodeFirestoreValue(val);
  }
  return result;
}

/**
 * Converts a Firestore REST document into a plain JS object with `_docId` metadata.
 */
export function decodeFirestoreDocument(doc: FirestoreDocumentRaw): Record<string, unknown> {
  const plain = decodeFirestoreFields(doc.fields);
  if (typeof doc.name === 'string') {
    const segments = doc.name.split('/').filter(Boolean);
    const docId = segments[segments.length - 1];
    if (docId && !plain._docId) {
      plain._docId = docId;
    }
  }
  if (doc.updateTime && !plain._updateTime) {
    plain._updateTime = doc.updateTime;
  }
  return plain;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function extractLatLng(obj: Record<string, unknown>): {lat: number; lng: number} | null {
  const directLat = Number(obj.lat ?? obj.latitude);
  const directLng = Number(obj.lng ?? obj.lon ?? obj.longitude);
  if (isValidLatLng(directLat, directLng)) {
    return {lat: Number(directLat.toFixed(6)), lng: Number(directLng.toFixed(6))};
  }

  const nestedKeys = ['location', 'coords', 'coordinates', 'position', 'geo', 'geoPoint'];
  for (const key of nestedKeys) {
    const val = obj[key];
    if (Array.isArray(val) && val.length >= 2) {
      const a = Number(val[0]);
      const b = Number(val[1]);
      // GeoJSON [lng, lat] vs [lat, lng] heuristic for Vietnam (lat ~20-24, lng ~102-110)
      if (a > 90 && isValidLatLng(b, a)) {
        return {lat: Number(b.toFixed(6)), lng: Number(a.toFixed(6))};
      }
      if (isValidLatLng(a, b)) {
        return {lat: Number(a.toFixed(6)), lng: Number(b.toFixed(6))};
      }
    } else if (val && typeof val === 'object') {
      const rec = val as Record<string, unknown>;
      const lat = Number(rec.lat ?? rec.latitude);
      const lng = Number(rec.lng ?? rec.lon ?? rec.longitude);
      if (isValidLatLng(lat, lng)) {
        return {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))};
      }
    }
  }

  return null;
}

function mapCategoryMeta(
  typeRaw: unknown,
  iconRaw: unknown,
  categoryRaw: unknown
): {category: string; categoryEn: string; categoryGroup: LocationCategoryGroup} {
  const type = String(typeRaw || '').trim().toLowerCase();
  const icon = String(iconRaw || '').trim().toLowerCase();
  const explicit = typeof categoryRaw === 'string' ? categoryRaw.trim() : '';

  if (type === 'hotel' || type === 'stay' || type === 'homestay' || icon === 'bed' || icon === 'hotel') {
    return {
      category: explicit || 'Lưu trú / Homestay',
      categoryEn: 'Stay / Homestay',
      categoryGroup: 'stay',
    };
  }

  if (icon === 'coffee' || type === 'cafe' || type === 'coffee') {
    return {
      category: explicit || 'Cà phê & Đồ uống',
      categoryEn: 'Cafe & Drinks',
      categoryGroup: 'food_cafe',
    };
  }

  if (type === 'food' || type === 'restaurant' || type === 'dining' || icon === 'utensils') {
    return {
      category: explicit || 'Ẩm thực / Nhà hàng',
      categoryEn: 'Dining / Restaurant',
      categoryGroup: 'food_cafe',
    };
  }

  if (type === 'shopping' || icon === 'shopping-bag' || icon === 'store') {
    return {
      category: explicit || 'Mua sắm / Đặc sản',
      categoryEn: 'Local Goods & Crafts',
      categoryGroup: 'tourism',
    };
  }

  return {
    category: explicit || 'Điểm tham quan / Check-in',
    categoryEn: 'Sightseeing / Check-in',
    categoryGroup: 'tourism',
  };
}

function toStringList(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const label = rec.name ?? rec.title ?? rec.label;
          const price = rec.price;
          if (typeof label === 'string' && label.trim()) {
            return price ? `${label.trim()} (${String(price)})` : label.trim();
          }
        }
        return '';
      })
      .filter(Boolean);
  }
  if (typeof val === 'string' && val.trim()) {
    return val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

interface ParsedFirestoreCandidate {
  loc: DongVanLocation;
  rankScore: number;
  updatedAtMs: number;
}

function parseLocationCandidate(raw: Record<string, unknown>): ParsedFirestoreCandidate | null {
  if (raw.isHidden === true || raw.hidden === true || raw.disabled === true) {
    return null;
  }

  const name =
    typeof raw.name === 'string'
      ? raw.name.trim()
      : typeof raw.title === 'string'
        ? raw.title.trim()
        : '';
  if (!name) return null;

  const coords = extractLatLng(raw);
  if (!coords) return null;

  const rawId =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : typeof raw._docId === 'string' && raw._docId.trim()
        ? raw._docId.trim()
        : '';
  const id = rawId ? slugifyLocationName(rawId) : slugifyLocationName(name);

  const catMeta = mapCategoryMeta(raw.type, raw.icon, raw.category);
  const rawDesc =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim()
      : typeof raw.desc === 'string' && raw.desc.trim()
        ? raw.desc.trim()
        : '';
  const address = typeof raw.address === 'string' ? raw.address.trim() : '';
  const phone = typeof raw.phone === 'string' ? raw.phone.trim() : '';
  const tags = toStringList(raw.tags);
  const menu = toStringList(raw.menu);
  const explicitAliases = toStringList(raw.aliases);

  const descParts: string[] = [];
  if (rawDesc) descParts.push(rawDesc);
  if (menu.length > 0) {
    const menuJoined = menu.slice(0, 6).join(', ');
    if (!normalizeSearchText(rawDesc).includes(normalizeSearchText(menuJoined))) {
      descParts.push(`Thực đơn/nổi bật: ${menuJoined}`);
    }
  }
  if (address) descParts.push(`Địa chỉ: ${address}`);
  if (phone) descParts.push(`SĐT: ${phone}`);
  if (descParts.length === 0 && tags.length > 0) {
    descParts.push(`${catMeta.category} (${tags.slice(0, 5).join(', ')}) tại Đồng Văn.`);
  }
  if (descParts.length === 0) {
    descParts.push(`${catMeta.category} tại Đồng Văn.`);
  }

  const aliasSet = new Set<string>();
  for (const a of explicitAliases) {
    if (a.length >= 2) aliasSet.add(a);
  }
  // Include meaningful tags that aren't overly generic single words
  for (const t of tags) {
    if (t.length >= 4 && normalizeSearchText(t) !== normalizeSearchText(name)) {
      aliasSet.add(t);
    }
  }

  const scoreNum = Number(raw.score ?? 0);
  const hasReward = raw.hasReward === true;
  const isFeatured =
    raw.isFeatured === true ||
    raw.featured === true ||
    hasReward ||
    (Number.isFinite(scoreNum) && scoreNum >= 100);

  const image =
    typeof raw.image === 'string' && /^https?:\/\//i.test(raw.image.trim())
      ? raw.image.trim()
      : undefined;

  const updatedAtRaw = raw.updatedAt ?? raw._updateTime;
  const updatedAtMs =
    typeof updatedAtRaw === 'string' && !Number.isNaN(Date.parse(updatedAtRaw))
      ? Date.parse(updatedAtRaw)
      : 0;

  const loc: DongVanLocation = {
    id,
    name,
    shortName:
      typeof raw.shortName === 'string' && raw.shortName.trim() ? raw.shortName.trim() : name,
    nameEn: typeof raw.nameEn === 'string' && raw.nameEn.trim() ? raw.nameEn.trim() : undefined,
    aliases: Array.from(aliasSet).slice(0, 12),
    lat: coords.lat,
    lng: coords.lng,
    description: descParts.join('. ').replace(/\.\./g, '.'),
    descriptionEn:
      typeof raw.descriptionEn === 'string' && raw.descriptionEn.trim()
        ? raw.descriptionEn.trim()
        : undefined,
    isFeatured,
    categoryGroup: catMeta.categoryGroup,
    category: catMeta.category,
    categoryEn: catMeta.categoryEn,
    image,
    highlightsVi: tags.length > 0 ? tags.slice(0, 6) : undefined,
    defaultBearing: 0,
    defaultPitch: 0,
    defaultZoom: 15.8,
    isFromFirebase: true,
  };

  const richnessBonus =
    (rawDesc ? 20 : 0) +
    (address ? 10 : 0) +
    (phone ? 10 : 0) +
    menu.length * 5 +
    tags.length * 3 +
    (image ? 5 : 0);

  return {
    loc,
    rankScore: (Number.isFinite(scoreNum) ? scoreNum : 0) + richnessBonus,
    updatedAtMs,
  };
}

function extractConfigFromObject(
  obj: Record<string, unknown>,
  target: FirebaseConfigPatch,
  knowledgeChunks: string[]
): void {
  // AI knowledge text fields
  const knowledgeKeys = [
    'aiKnowledge',
    'ai_knowledge',
    'knowledge',
    'aiData',
    'ai_data',
    'prompt',
    'customPrompt',
    'notes',
    'guideNotes',
  ];
  for (const key of knowledgeKeys) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim().length > 2) {
      knowledgeChunks.push(v.trim());
    } else if (Array.isArray(v)) {
      const lines = v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      if (lines.length > 0) knowledgeChunks.push(lines.join('\n'));
    }
  }

  // Goong API key
  const goongKey = obj.goongApiKey ?? obj.goongMapTilesKey ?? obj.goong_api_key;
  if (typeof goongKey === 'string' && goongKey.trim().length >= 10) {
    target.goongApiKey = goongKey.trim();
  }

  // Kiosk settings / preferences
  const settingsObj =
    obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
      ? (obj.settings as Record<string, unknown>)
      : obj;

  const vehicle = settingsObj.vehicle;
  if (vehicle === 'car' || vehicle === 'motorbike') {
    target.vehicle = vehicle as VehicleMode;
  }

  const voice = settingsObj.voice;
  if (
    voice === 'Aoede' ||
    voice === 'Kore' ||
    voice === 'Zephyr' ||
    voice === 'Fenrir' ||
    voice === 'Puck'
  ) {
    target.voice = voice as GeminiVoiceName;
  }

  const basemap = settingsObj.basemap;
  if (basemap === 'street' || basemap === 'satellite') {
    target.basemap = basemap as BasemapStyle;
  }

  if (typeof settingsObj.strictTopicLock === 'boolean') {
    target.strictTopicLock = settingsObj.strictTopicLock;
  }

  // Fixed Kiosk origin
  const kioskRaw = obj.kioskOrigin ?? settingsObj.kioskOrigin;
  if (kioskRaw && typeof kioskRaw === 'object' && !Array.isArray(kioskRaw)) {
    const kRec = kioskRaw as Record<string, unknown>;
    const lat = Number(kRec.lat ?? kRec.latitude);
    const lng = Number(kRec.lng ?? kRec.longitude);
    if (isValidLatLng(lat, lng)) {
      target.kioskOrigin = {
        enabled: kRec.enabled !== false,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        label: typeof kRec.label === 'string' ? kRec.label : undefined,
      };
    }
  }

  // Coordinate overrides map
  const overridesRaw = obj.coordOverrides ?? obj.coord_overrides;
  if (overridesRaw && typeof overridesRaw === 'object' && !Array.isArray(overridesRaw)) {
    const nextOverrides: Record<string, {lat: number; lng: number}> = {
      ...(target.coordOverrides || {}),
    };
    for (const [locId, val] of Object.entries(overridesRaw as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        const rec = val as Record<string, unknown>;
        const lat = Number(rec.lat ?? rec.latitude);
        const lng = Number(rec.lng ?? rec.longitude);
        if (isValidLatLng(lat, lng)) {
          nextOverrides[locId] = {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))};
        }
      }
    }
    if (Object.keys(nextOverrides).length > 0) {
      target.coordOverrides = nextOverrides;
    }
  }
}

function collectCandidatesFromPlainDoc(
  doc: Record<string, unknown>,
  candidates: ParsedFirestoreCandidate[],
  configPatch: FirebaseConfigPatch,
  knowledgeChunks: string[]
): void {
  extractConfigFromObject(doc, configPatch, knowledgeChunks);

  // Check if this document itself is a location record (has name + lat/lng)
  const selfCandidate = parseLocationCandidate(doc);
  if (selfCandidate) {
    candidates.push(selfCandidate);
  }

  // Check if this document bundles an array or map of locations
  const listKeys = ['locations', 'places', 'pois', 'items', 'markers', 'spots', 'destinations', 'data'];
  for (const key of listKeys) {
    const val = doc[key];
    if (Array.isArray(val)) {
      for (const entry of val) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const parsed = parseLocationCandidate(entry as Record<string, unknown>);
          if (parsed) candidates.push(parsed);
        }
      }
    } else if (val && typeof val === 'object') {
      for (const [entryKey, entryVal] of Object.entries(val as Record<string, unknown>)) {
        if (entryVal && typeof entryVal === 'object' && !Array.isArray(entryVal)) {
          const parsed = parseLocationCandidate({
            _docId: entryKey,
            ...(entryVal as Record<string, unknown>),
          });
          if (parsed) candidates.push(parsed);
        }
      }
    }
  }
}

function deduplicateCandidates(candidates: ParsedFirestoreCandidate[]): DongVanLocation[] {
  const byNormName = new Map<string, ParsedFirestoreCandidate>();
  for (const item of candidates) {
    const norm = normalizeSearchText(item.loc.name);
    if (!norm) continue;
    const prev = byNormName.get(norm);
    if (!prev) {
      byNormName.set(norm, item);
      continue;
    }
    if (
      item.rankScore > prev.rankScore ||
      (item.rankScore === prev.rankScore && item.updatedAtMs > prev.updatedAtMs)
    ) {
      byNormName.set(norm, item);
    }
  }

  return Array.from(byNormName.values())
    .sort((a, b) => b.rankScore - a.rankScore)
    .map((c) => c.loc);
}

function getParentCollectionUrl(docUrl: string): string | null {
  try {
    const parsed = new URL(docUrl);
    const marker = '/documents/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return null;
    const relPath = parsed.pathname.slice(idx + marker.length).replace(/\/+$/, '');
    const parts = relPath.split('/').filter(Boolean);
    // Firestore REST document path always has an EVEN number of segments: collection/docId
    if (parts.length >= 2 && parts.length % 2 === 0) {
      const parentRel = parts.slice(0, -1).join('/');
      return `${parsed.origin}${parsed.pathname.slice(0, idx + marker.length)}${parentRel}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export interface SyncFirestoreResult {
  ok: boolean;
  cache?: FirebaseSyncCache;
  errorCode?: 'PERMISSION_DENIED' | 'NOT_FOUND' | 'NETWORK' | 'PARSE' | 'HTTP_ERROR';
  errorMessageVi?: string;
  errorMessageEn?: string;
}

/**
 * Fetches & decodes data from the user's Firestore REST API URL.
 * If the URL points to a single location document inside a collection (such as `config/{docId}`),
 * it also attempts to list the parent collection so all locations & config docs sync automatically.
 */
export async function syncFromFirestoreRest(
  url: string = DEFAULT_FIRESTORE_CONFIG_URL
): Promise<SyncFirestoreResult> {
  const cleanUrl = url.trim() || DEFAULT_FIRESTORE_CONFIG_URL;

  try {
    const res = await fetchJsonWithTimeout(cleanUrl, 10000);

    if (!res.ok) {
      let apiStatus = '';
      try {
        const errBody = (await res.json()) as {error?: {status?: string; message?: string}};
        apiStatus = String(errBody?.error?.status || '');
      } catch {
        // ignore JSON parse failure on error body
      }

      if (res.status === 401 || res.status === 403 || apiStatus === 'PERMISSION_DENIED') {
        return {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          errorMessageVi:
            'Bị chặn quyền truy cập (403 PERMISSION_DENIED): Firestore Security Rules hiện không cho phép đọc công khai đường dẫn này.',
          errorMessageEn:
            'Access denied (403 PERMISSION_DENIED): Firestore Security Rules are blocking public read access to this path.',
        };
      }

      if (res.status === 404 || apiStatus === 'NOT_FOUND') {
        return {
          ok: false,
          errorCode: 'NOT_FOUND',
          errorMessageVi: 'Không tìm thấy tài liệu cấu hình trên Firebase Firestore (404).',
          errorMessageEn: 'Firestore document not found (404).',
        };
      }

      return {
        ok: false,
        errorCode: 'HTTP_ERROR',
        errorMessageVi: `Firebase Firestore trả về lỗi HTTP ${res.status}.`,
        errorMessageEn: `Firebase Firestore returned HTTP ${res.status}.`,
      };
    }

    const rawPayload = (await res.json()) as FirestoreDocumentRaw & FirestoreCollectionRaw;
    const candidates: ParsedFirestoreCandidate[] = [];
    const configPatch: FirebaseConfigPatch = {};
    const knowledgeChunks: string[] = [];
    let collectionSynced = false;

    if (Array.isArray(rawPayload.documents)) {
      collectionSynced = true;
      for (const doc of rawPayload.documents) {
        collectCandidatesFromPlainDoc(
          decodeFirestoreDocument(doc),
          candidates,
          configPatch,
          knowledgeChunks
        );
      }
    } else if (rawPayload.fields && typeof rawPayload.fields === 'object') {
      const decodedPrimary = decodeFirestoreDocument(rawPayload);
      collectCandidatesFromPlainDoc(decodedPrimary, candidates, configPatch, knowledgeChunks);

      // If the primary document itself is a single location item inside a collection (e.g. config/{id}),
      // also fetch sibling documents in the parent collection so every synced place is loaded.
      const isSingleLocationDoc =
        candidates.length === 1 &&
        !Array.isArray(decodedPrimary.locations) &&
        !Array.isArray(decodedPrimary.places);
      const parentUrl = isSingleLocationDoc ? getParentCollectionUrl(cleanUrl) : null;

      if (parentUrl) {
        try {
          let pageToken: string | undefined;
          let pageCount = 0;
          do {
            const pageUrl = `${parentUrl}?pageSize=200${
              pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
            }`;
            const colRes = await fetchJsonWithTimeout(pageUrl, 10000);
            if (!colRes.ok) break;
            const colData = (await colRes.json()) as FirestoreCollectionRaw;
            if (Array.isArray(colData.documents) && colData.documents.length > 0) {
              collectionSynced = true;
              for (const doc of colData.documents) {
                collectCandidatesFromPlainDoc(
                  decodeFirestoreDocument(doc),
                  candidates,
                  configPatch,
                  knowledgeChunks
                );
              }
            }
            pageToken = colData.nextPageToken;
            pageCount += 1;
          } while (pageToken && pageCount < 3);
        } catch {
          // Silently fall back to the single primary document already decoded
        }
      }
    } else {
      return {
        ok: false,
        errorCode: 'PARSE',
        errorMessageVi: 'Định dạng JSON trả về từ Firestore không hợp lệ.',
        errorMessageEn: 'Unexpected JSON format returned by Firestore.',
      };
    }

    if (knowledgeChunks.length > 0) {
      configPatch.aiKnowledge = Array.from(new Set(knowledgeChunks))
        .join('\n\n')
        .slice(0, 60000);
    }

    const dedupedLocations = deduplicateCandidates(candidates);
    const cache: FirebaseSyncCache = {
      sourceUrl: cleanUrl,
      syncedAt: new Date().toISOString(),
      locations: dedupedLocations,
      configPatch,
      collectionSynced,
    };

    saveFirebaseSyncCache(cache);
    return {ok: true, cache};
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      ok: false,
      errorCode: 'NETWORK',
      errorMessageVi: isAbort
        ? 'Kết nối tới Firebase Firestore quá thời gian chờ. Đang dùng dữ liệu đã lưu gần nhất.'
        : 'Không thể kết nối Firebase Firestore (kiểm tra mạng hoặc CORS). Đang dùng dữ liệu đã lưu gần nhất.',
      errorMessageEn: isAbort
        ? 'Firebase Firestore request timed out. Using latest cached data.'
        : 'Could not reach Firebase Firestore (network/CORS). Using latest cached data.',
    };
  }
}

export function loadFirebaseSyncCache(): FirebaseSyncCache | null {
  try {
    const raw = localStorage.getItem(FIRESTORE_SYNC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseSyncCache>;
    if (!parsed || !Array.isArray(parsed.locations)) return null;
    const validLocations = parsed.locations.filter(
      (loc): loc is DongVanLocation =>
        Boolean(loc) &&
        typeof loc.id === 'string' &&
        typeof loc.name === 'string' &&
        isValidLatLng(Number(loc.lat), Number(loc.lng))
    );
    return {
      sourceUrl:
        typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : DEFAULT_FIRESTORE_CONFIG_URL,
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : new Date().toISOString(),
      locations: validLocations.map((l) => ({...l, isFromFirebase: true})),
      configPatch:
        parsed.configPatch && typeof parsed.configPatch === 'object' ? parsed.configPatch : {},
      collectionSynced: Boolean(parsed.collectionSynced),
    };
  } catch {
    return null;
  }
}

export function saveFirebaseSyncCache(cache: FirebaseSyncCache): void {
  try {
    localStorage.setItem(FIRESTORE_SYNC_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Merges Firebase locations with default locations (Firebase coordinates, phone/address/menu
 * and featured flags take priority over static defaults, while preserving default rich aliases
 * and fallback descriptions). Local manual coordOverrides still win if edited on device.
 */
export function mergeDefaultAndFirebaseLocations(
  defaultLocations: DongVanLocation[],
  firebaseLocations: DongVanLocation[],
  localCoordOverrides: Record<string, {lat: number; lng: number}>
): DongVanLocation[] {
  if (firebaseLocations.length === 0) {
    return defaultLocations.map((loc) => {
      const ov = localCoordOverrides[loc.id];
      return ov ? {...loc, lat: ov.lat, lng: ov.lng} : loc;
    });
  }

  // Index default locations by normalized name and aliases for smart matching
  const defaultMatchIndex = new Map<string, number>();
  defaultLocations.forEach((def, idx) => {
    defaultMatchIndex.set(def.id, idx);
    const normName = normalizeSearchText(def.name);
    if (normName) defaultMatchIndex.set(normName, idx);
    for (const alias of def.aliases) {
      const na = normalizeSearchText(alias);
      if (na && na.length >= 4 && !defaultMatchIndex.has(na)) {
        defaultMatchIndex.set(na, idx);
      }
    }
  });

  const mergedDefaults: DongVanLocation[] = defaultLocations.map((loc) => ({...loc}));
  const extraFirebaseLocations: DongVanLocation[] = [];

  for (const fbLoc of firebaseLocations) {
    const fbNormName = normalizeSearchText(fbLoc.name);
    const matchedIdx =
      defaultMatchIndex.get(fbLoc.id) ??
      defaultMatchIndex.get(fbNormName) ??
      fbLoc.aliases
        .map((a) => defaultMatchIndex.get(normalizeSearchText(a)))
        .find((i): i is number => typeof i === 'number');

    if (typeof matchedIdx === 'number') {
      const base = mergedDefaults[matchedIdx];
      const mergedAliases = Array.from(
        new Set([
          ...base.aliases,
          ...fbLoc.aliases,
          ...(fbLoc.name !== base.name ? [fbLoc.name] : []),
        ])
      );
      const hasRichFbDesc =
        Boolean(fbLoc.description) &&
        !fbLoc.description.endsWith('tại Đồng Văn.') &&
        fbLoc.description.length > 18;
      const mergedDescription = hasRichFbDesc
        ? `${fbLoc.description} ${base.description}`.slice(0, 650)
        : base.description;

      mergedDefaults[matchedIdx] = {
        ...base,
        // Firebase coords override static defaults (unless user manually overrode locally below)
        lat: fbLoc.lat,
        lng: fbLoc.lng,
        description: mergedDescription,
        image: fbLoc.image || base.image,
        aliases: mergedAliases,
        isFeatured: Boolean(base.isFeatured || fbLoc.isFeatured),
        isFromFirebase: true,
      };
    } else {
      extraFirebaseLocations.push(fbLoc);
    }
  }

  const combined = [...mergedDefaults, ...extraFirebaseLocations];
  return combined.map((loc) => {
    const ov = localCoordOverrides[loc.id];
    return ov ? {...loc, lat: ov.lat, lng: ov.lng} : loc;
  });
}
