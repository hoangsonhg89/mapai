import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI} from '@google/genai';
import {
  applyCoordOverrides,
  DEFAULT_LOCATIONS,
  findMatchingLocationsInQuery,
} from './src/data/locations.ts';
import type {DongVanLocation} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Shared Gemini clients (server-side only, never exposed to browser)
const GEMINI_HEADERS = {
  'User-Agent': 'aistudio-build',
};

const defaultGeminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
const liveModeApiKey = (process.env.LIVE_MODE_API_KEY || defaultGeminiApiKey).trim();
const isLiveModeVertexExpress = liveModeApiKey.startsWith('AQ.');

const createGenAiClient = (
  apiKey: string,
  opts?: {apiVersion?: string; fastFail?: boolean}
) =>
  new GoogleGenAI({
    apiKey,
    ...(apiKey.startsWith('AQ.') ? {vertexai: true} : {}),
    ...(opts?.apiVersion ? {apiVersion: opts.apiVersion} : {}),
    httpOptions: {
      headers: GEMINI_HEADERS,
      ...(opts?.fastFail ? {retryOptions: {attempts: 1}} : {}),
    },
  });

const ai = createGenAiClient(defaultGeminiApiKey);
const liveAi =
  liveModeApiKey && liveModeApiKey !== defaultGeminiApiKey
    ? createGenAiClient(liveModeApiKey, {fastFail: true})
    : isLiveModeVertexExpress
      ? createGenAiClient(liveModeApiKey, {fastFail: true})
      : ai;

// Dedicated v1beta & legacy TTS clients with fast-fail (attempts: 1) so 429 fails over in <150ms
const audioAi = createGenAiClient(defaultGeminiApiKey, {apiVersion: 'v1beta', fastFail: true});
const legacyTtsAi = createGenAiClient(defaultGeminiApiKey, {fastFail: true});
const liveAudioAi =
  liveModeApiKey && !isLiveModeVertexExpress && liveModeApiKey !== defaultGeminiApiKey
    ? createGenAiClient(liveModeApiKey, {apiVersion: 'v1beta', fastFail: true})
    : audioAi;

// Circuit-breaker cooldowns so rejected keys or exhausted TTS models are skipped in 0ms
let liveKeyCooldownUntil = 0;
const ttsModelCooldownUntil = new Map<string, number>();
const isLiveKeyOnCooldown = () => Date.now() < liveKeyCooldownUntil;
const markLiveKeyCooldown = () => {
  liveKeyCooldownUntil = Date.now() + 10 * 60_000;
};

const DEFAULT_LOCATIONS_BY_ID: Record<string, DongVanLocation> = Object.fromEntries(
  DEFAULT_LOCATIONS.map((l) => [l.id, l])
);

function estimateMountainRoadMetrics(
  originLngLat: [number, number],
  destLngLat: [number, number]
): {distanceKm: number; durationMinCar: number; durationMinMotorbike: number} {
  const straightKm = haversineKm(originLngLat, destLngLat);
  const distanceKm = Number(Math.max(0.2, straightKm * 1.42).toFixed(1));
  const durationMinCar = Math.max(2, Math.round((distanceKm / 28) * 60));
  const durationMinMotorbike = Math.max(2, Math.round((distanceKm / 24) * 60));
  return {distanceKm, durationMinCar, durationMinMotorbike};
}

function buildSystemInstruction(
  locations: DongVanLocation[],
  originCoords: [number, number],
  originLabelVi: string,
  originLabelEn: string,
  aiKnowledge: string,
  strictTopicLock: boolean
): string {
  const ids = locations.map((l) => l.id).join(', ');
  const featuredList = locations.filter((l) => l.isFeatured);
  const otherList = locations.filter((l) => !l.isFeatured);

  const formatLoc = (l: DongVanLocation) => {
    const aliasStr = l.aliases?.length ? ` (${l.aliases.slice(0, 5).join(', ')})` : '';
    const cat = l.category ? ` [${l.category}]` : '';
    const est = estimateMountainRoadMetrics(originCoords, [l.lng, l.lat]);
    const distTag = ` | Đường bộ ước tính từ ${originLabelVi}: ~${est.distanceKm} km (~${est.durationMinCar} phút ô tô / ~${est.durationMinMotorbike} phút xe máy)`;
    const note = l.roadNotesVi ? ` | Lưu ý: ${l.roadNotesVi}` : '';
    return `- ${l.isFeatured ? '⭐ ' : ''}"${l.id}": ${l.name}${aliasStr}${cat} — ${l.description}${distTag}${note}`;
  };

  const featuredText = featuredList.map(formatLoc).join('\n');
  const otherText = otherList.map(formatLoc).join('\n');

  const knowledgeBlock = aiKnowledge
    ? `\nBỘ TÀI LIỆU "DỮ LIỆU AI" DO CHỦ SỞ HỮU CUNG CẤP (NGUỒN TƯ VẤN SỐ 1 — ĐỌC KỸ TOÀN BỘ, LẤY ĐÚNG TÊN QUÁN, MÓN NGON, KHÁCH SẠN/HOMESTAY, ĐIỂM THAM QUAN, GIÁ CẢ, GIỜ MỞ CỬA, HOTLINE TỪ ĐÂY):\n"""\n${aiKnowledge}\n"""\n`
    : '';

  const strictTopicRule = strictTopicLock
    ? `7. KHÓA CHỦ ĐỀ CHẶT (BẮT BUỘC): CHỈ trả lời câu hỏi về du lịch Cao nguyên đá Đồng Văn, tư vấn ăn uống/lưu trú/tham quan, chỉ đường, địa điểm hoặc thông tin có trong bộ tài liệu/Firebase đã nạp. Nếu khách hỏi chuyện hoàn toàn lạc đề, từ chối bằng đúng câu: "Xin lỗi, tôi chỉ hỗ trợ tư vấn du lịch và chỉ đường tại Đồng Văn." (tiếng Anh: "Sorry, I only assist with travel advice and directions in Dong Van."), đặt map_action.action="overview", from_id="", to_id="", waypoints=[], highlight_tip="".`
    : `7. Ưu tiên xoay quanh tư vấn du lịch Đồng Văn và giữ câu trả lời ngắn gọn, đúng trọng tâm.`;

  return `Bạn là Hướng dẫn viên & Chuyên gia Tư vấn Du lịch AI tại Cao Nguyên Đá Đồng Văn (Hà Giang). Điểm xuất phát hiện tại: ${originLabelVi} (${originLabelEn}).
${knowledgeBlock}
ĐỊA ĐIỂM ƯU TIÊN TỪ FIREBASE (ưu tiên giới thiệu khi khách hỏi lưu trú/nhà hàng/cà phê/pub):
${featuredText || '(chưa có)'}

DANH SÁCH ĐỊA ĐIỂM FIREBASE & TỰ THÊM:
${otherText || '(chưa có)'}

QUY TẮC CỨNG (SIÊU NHANH & TỰ NHIÊN):
1. Trả lời cùng ngôn ngữ với khách ("vi-VN" hoặc "en-US"), văn nói thân thiện, tự nhiên như nữ hướng dẫn viên Hà Nội, KHÔNG dùng markdown hay gạch đầu dòng.
2. TẬN DỤNG TRIỆT ĐỂ BỘ TÀI LIỆU "DỮ LIỆU AI" & DANH SÁCH FIREBASE: Lấy chính xác tên quán, món ăn đặc sản, khách sạn/homestay, điểm tham quan, giá cả, giờ mở cửa, hotline từ nguồn đã nạp. TUYỆT ĐỐI KHÔNG tự bịa thông tin sai lệch.
3. NGẮN GỌN TỐI ĐA — ĐÚNG 2 CÂU (TỐI ĐA 35–45 TỪ) ĐỂ PHẢN HỒI SIÊU NHANH:
   - TÌNH HUỐNG A — TƯ VẤN / GỢI Ý CHUNG (VD: "Có nhà hàng nào ngon?", "Gợi ý khách sạn đẹp?", "Điểm du lịch nổi tiếng?"):
     + Câu 1: Gợi ý đúng 2–3 cái tên nổi bật nhất (kèm món ngon/ưu điểm) lấy trực tiếp từ Dữ liệu AI & Firebase.
     + Câu 2: Hỏi ngắn gọn khách muốn chỉ đường tới địa điểm nào (VD: "Bạn muốn mình chỉ đường tới địa điểm nào trong số này?").
     + map_action: Nếu chỉ có 1 điểm nổi bật cụ thể nằm trong danh sách ID -> action="draw_route", to_id là ID đó (from_id=""). Nếu gợi ý 2–3 điểm chờ khách chọn -> action="overview", to_id="", from_id="".
   - TÌNH HUỐNG B — CHỈ ĐƯỜNG / CHỌN 1 ĐIỂM CỤ THỂ (VD: "Chỉ đường tới CND Hostel", "Đi Mỏm đá Tử Thần"):
     + TUYỆT ĐỐI KHÔNG trả lời cụt lủn "Đã chỉ đường đến X".
     + Câu 1: Nêu ngay khoảng cách (km), thời gian di chuyển từ ${originLabelVi} theo OSRM kèm 1 nét đặc sắc nổi bật nhất từ dữ liệu Firebase / Dữ liệu AI.
     + Câu 2: Báo thân thiện đã vẽ sẵn lộ trình và mã QR trên màn hình (VD: "Mình đã vẽ sẵn đường đi và mã QR trên màn hình cho bạn nhé.").
     + LUÔN đặt map_action.action = "draw_route" với to_id chính xác từ danh sách ID bên dưới (from_id="" nếu 1 điểm đích).
4. KẾT NỐI HỘI THOẠI LIÊN TỤC: Nếu ở lượt trước vừa gợi ý vài điểm và lượt này khách chọn 1 điểm (VD: "đi quán đầu tiên", nói tên điểm), lập tức chuyển sang Tình huống B để thuyết minh và chỉ đường ngay.
5. ID chỉ chọn từ danh sách thực tế đã đồng bộ: ${ids || '(chưa có địa điểm)'} (hoặc ""). Mặc định vehicle="car" trừ khi khách nói rõ xe máy.
6. highlight_tip: 1 mẹo ngắn (< 10 từ) hoặc "".
${strictTopicRule}`;
}

const ASSISTANT_SCHEMA = {
  type: 'object',
  properties: {
    reply_text: {
      type: 'string',
      description:
        'Ultra-concise warm spoken tour-guide reply in EXACTLY 2 short sentences (35-45 words max). Plain prose, no markdown. For consultation, suggest 2-3 highlights from AI Data/Firebase then ask which to route to. For a specific destination, combine exact OSRM distance/duration + 1 standout highlight in sentence 1, and note the map route & QR in sentence 2.',
    },
    language: {
      type: 'string',
      enum: ['vi-VN', 'en-US'],
      description: 'Language matching the tourist query.',
    },
    highlight_tip: {
      type: 'string',
      description: 'Ultra-short road or local tip under 12 words in the same language.',
    },
    map_action: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['fly_to', 'draw_route', 'overview'],
        },
        from_id: {
          type: 'string',
          description: 'Starting location ID from the allowed list, or empty string.',
        },
        to_id: {
          type: 'string',
          description: 'Destination location ID from the allowed list, or empty string.',
        },
        waypoints: {
          type: 'array',
          items: {type: 'string'},
          description: 'Ordered intermediate stop IDs between from_id and to_id.',
        },
        vehicle: {
          type: 'string',
          enum: ['motorbike', 'car'],
          description: 'Default to car unless motorbike is explicitly mentioned.',
        },
      },
      required: ['action', 'from_id', 'to_id', 'waypoints', 'vehicle'],
    },
  },
  required: ['reply_text', 'language', 'highlight_tip', 'map_action'],
};

interface CachedRoutePayload {
  stopIds: string[];
  stopCoords: [number, number][];
  coordinates: [number, number][];
  distanceKm: number;
  durationMinCar: number;
  durationMinMotorbike: number;
  source: 'osrm' | 'fallback-curve';
}

const routeCache = new Map<string, CachedRoutePayload>();

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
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

function buildFallbackMountainCurve(stopCoords: [number, number][]) {
  const coords: [number, number][] = [];
  let totalStraightKm = 0;

  for (let s = 0; s < stopCoords.length - 1; s++) {
    const start = stopCoords[s];
    const end = stopCoords[s + 1];
    totalStraightKm += haversineKm(start, end);

    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const len = Math.hypot(dx, dy) || 0.001;
    const nx = -dy / len;
    const ny = dx / len;
    const steps = 42;

    for (let i = 0; i <= steps; i++) {
      if (s > 0 && i === 0) continue;
      const t = i / steps;
      const envelope = Math.sin(Math.PI * t);
      const offset = envelope * Math.sin(Math.PI * 2.5 * t) * Math.min(len * 0.12, 0.012);
      coords.push([start[0] + dx * t + nx * offset, start[1] + dy * t + ny * offset]);
    }
  }

  const distanceKm = Number((totalStraightKm * 1.42).toFixed(1));
  const durationMinCar = Math.max(8, Math.round((distanceKm / 30) * 60));
  const durationMinMotorbike = Math.max(10, Math.round((distanceKm / 26) * 60));

  return {
    coordinates: coords,
    distanceKm,
    durationMinCar,
    durationMinMotorbike,
    source: 'fallback-curve' as const,
  };
}

async function resolveOsrmRoute(
  stopCoords: [number, number][],
  stopIds: string[],
  timeoutMs = 5500
): Promise<CachedRoutePayload> {
  const coordPath = stopCoords
    .map(([lng, lat]) => `${Number(lng).toFixed(6)},${Number(lat).toFixed(6)}`)
    .join(';');

  const cached = routeCache.get(coordPath);
  if (cached) {
    return {...cached, stopIds: stopIds.length ? stopIds : cached.stopIds};
  }

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordPath}?overview=full&geometries=geojson&steps=false`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const upstream = await fetch(osrmUrl, {
      signal: controller.signal,
      headers: {'User-Agent': 'DongVanGuide-Kiosk-PWA/1.0'},
    });
    clearTimeout(timeout);

    if (!upstream.ok) {
      throw new Error(`OSRM HTTP ${upstream.status}`);
    }

    const data = await upstream.json();
    const route = data?.routes?.[0];
    if (!route?.geometry?.coordinates || route.geometry.coordinates.length < 2) {
      throw new Error('OSRM returned empty geometry');
    }

    const distanceKm = Number((route.distance / 1000).toFixed(1));
    const osrmMin = Math.round(route.duration / 60);
    const durationMinCar = Math.max(osrmMin, Math.round((distanceKm / 30) * 60));
    const durationMinMotorbike = Math.max(
      Math.round(durationMinCar * 1.15),
      Math.round((distanceKm / 25) * 60)
    );

    const payload: CachedRoutePayload = {
      stopIds,
      stopCoords,
      coordinates: route.geometry.coordinates,
      distanceKm,
      durationMinCar,
      durationMinMotorbike,
      source: 'osrm',
    };
    routeCache.set(coordPath, payload);
    return payload;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[resolveOsrmRoute] OSRM fallback triggered:', msg);
    const fallback = buildFallbackMountainCurve(stopCoords);
    return {stopIds, stopCoords, ...fallback};
  }
}

interface RawMapAction {
  action?: string;
  from_id?: string;
  to_id?: string;
  waypoints?: unknown;
  vehicle?: string;
}

function sanitizeCustomLocations(rawList: unknown): DongVanLocation[] {
  if (!Array.isArray(rawList)) return [];
  const out: DongVanLocation[] = [];

  for (const item of rawList.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : '';
    const lat = Number(rec.lat);
    const lng = Number(rec.lng);
    if (
      !id ||
      !name ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      continue;
    }
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases
          .map((a) => String(a).trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 12)
      : [];
    const description =
      typeof rec.description === 'string' ? rec.description.trim().slice(0, 500) : '';
    const category =
      typeof rec.category === 'string' ? rec.category.trim().slice(0, 60) : undefined;
    const isFeatured = Boolean(rec.isFeatured);
    const isFromFirebase = Boolean(rec.isFromFirebase);
    out.push({
      id,
      name,
      aliases,
      lat,
      lng,
      description,
      category,
      isFeatured,
      isFromFirebase,
      isCustom: !isFromFirebase,
    });
  }
  return out;
}

function sanitizeAndEnforceAutoRoute(
  raw: RawMapAction | undefined,
  userMessage: string,
  replyText: string,
  allLocations: DongVanLocation[],
  preferredVehicle: string,
  hasUserPosition: boolean
) {
  const validSet = new Set(allLocations.map((l) => l.id));
  const vehicle =
    raw?.vehicle === 'motorbike'
      ? 'motorbike'
      : raw?.vehicle === 'car'
        ? 'car'
        : preferredVehicle === 'motorbike'
          ? 'motorbike'
          : 'car';

  let action: 'draw_route' | 'fly_to' | 'overview' =
    raw?.action === 'draw_route' || raw?.action === 'fly_to' || raw?.action === 'overview'
      ? raw.action
      : 'overview';
  let from_id = raw?.from_id && validSet.has(raw.from_id) ? raw.from_id : '';
  let to_id = raw?.to_id && validSet.has(raw.to_id) ? raw.to_id : '';
  let waypoints = Array.isArray(raw?.waypoints)
    ? raw.waypoints.filter(
        (id: unknown): id is string =>
          typeof id === 'string' && validSet.has(id) && id !== from_id && id !== to_id
      )
    : [];

  // Requirement: Whenever user mentions any Firebase/custom location directly by name or alias,
  // ALWAYS auto-route to that location (leaving from_id = "" so client routes from GPS/Kiosk/fallback origin).
  const matched = findMatchingLocationsInQuery(userMessage, allLocations);

  if (matched.length === 1) {
    action = 'draw_route';
    from_id = '';
    to_id = matched[0].id;
    waypoints = [];
  } else if (matched.length >= 2 && action !== 'draw_route') {
    const ids = matched.map((m) => m.id);
    action = 'draw_route';
    from_id = ids[0];
    to_id = ids[ids.length - 1];
    waypoints = ids.slice(1, -1);
  } else if (matched.length === 0 && action === 'overview' && !to_id && replyText) {
    // If consultation reply spotlights exactly 1 concrete place from Firebase/custom DB, route to it!
    const mentionedInReply = findMatchingLocationsInQuery(replyText, allLocations);
    if (mentionedInReply.length === 1) {
      action = 'draw_route';
      from_id = '';
      to_id = mentionedInReply[0].id;
      waypoints = [];
    }
  }

  // Always upgrade any single-destination fly_to (e.g. "giới thiệu về..." or single recommendation) to draw_route
  if (action === 'fly_to' && to_id) {
    action = 'draw_route';
    from_id = from_id && from_id !== to_id ? from_id : '';
    waypoints = [];
  }

  if (action === 'draw_route') {
    if (!to_id) {
      return {action: 'overview' as const, from_id: '', to_id: '', waypoints: [], vehicle};
    }
    if (from_id === to_id) {
      from_id = '';
    }
  }

  if (action === 'fly_to' && !to_id) {
    return {action: 'overview' as const, from_id: '', to_id: '', waypoints: [], vehicle};
  }

  // Keep hasUserPosition referenced cleanly
  void hasUserPosition;

  return {action, from_id, to_id, waypoints, vehicle};
}

function parseCoordsQuery(coordsParam: string): [number, number][] {
  if (!coordsParam) return [];
  const pairs = coordsParam.split(';').filter(Boolean);
  const out: [number, number][] = [];
  for (const pair of pairs.slice(0, 12)) {
    const [lngStr, latStr] = pair.split(',');
    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      out.push([lng, lat]);
    }
  }
  return out;
}

async function createServer() {
  const app = express();
  app.use(express.json({limit: '1mb'}));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ok: true, landmarks: DEFAULT_LOCATIONS.length});
  });

  // Serve MapLibre GL v6 self-contained ESM worker directly with correct JS MIME type
  app.get('/maplibre-gl-worker.mjs', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.resolve(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'));
  });

  // AI Tourist Guide endpoint (Structured JSON Output via Interactions API)
  const classifyGeminiError = (err: unknown) => {
    const errObj = err as {status?: number; statusCode?: number; message?: string};
    const status = Number(errObj?.status || errObj?.statusCode || 500);
    const rawMsg = String(errObj?.message || '');
    const lower = rawMsg.toLowerCase();

    if (
      status === 429 ||
      lower.includes('resource_exhausted') ||
      lower.includes('quota') ||
      lower.includes('rate limit')
    ) {
      return {
        httpStatus: 429,
        code: 'RESOURCE_EXHAUSTED',
        error:
          'Gemini API đã hết hạn mức (429 Quota). Hãy kiểm tra hạn mức hoặc đổi gói trong Settings > Secrets.',
      };
    }

    if (
      status === 401 ||
      status === 403 ||
      lower.includes('api_key_invalid') ||
      lower.includes('permission_denied') ||
      lower.includes('api key not valid')
    ) {
      return {
        httpStatus: status === 401 ? 401 : 403,
        code: 'API_KEY_INVALID',
        error:
          'API Key không hợp lệ hoặc bị từ chối quyền. Vui lòng kiểm tra LIVE_MODE_API_KEY / GEMINI_API_KEY trong Settings > Secrets.',
      };
    }

    if (status === 404 || lower.includes('not_found')) {
      return {
        httpStatus: 404,
        code: 'MODEL_NOT_FOUND',
        error: 'Model Gemini AI tạm thời không khả dụng (404). Vui lòng thử lại sau.',
      };
    }

    return {
      httpStatus: status >= 400 && status < 600 ? status : 502,
      code: 'UPSTREAM_ERROR',
      error: 'Không thể kết nối máy chủ Gemini AI lúc này. Vui lòng kiểm tra mạng và thử lại.',
    };
  };

  const shouldFallbackToDefaultKey = (err: unknown): boolean => {
    if (!defaultGeminiApiKey || !liveModeApiKey || liveModeApiKey === defaultGeminiApiKey) {
      return false;
    }
    const status = Number(
      (err as {status?: number; statusCode?: number})?.status ||
        (err as {statusCode?: number})?.statusCode ||
        0
    );
    const msg = String((err as {message?: string})?.message || '').toLowerCase();
    return (
      status === 400 ||
      status === 401 ||
      status === 403 ||
      status === 404 ||
      msg.includes('permission_denied') ||
      msg.includes('api_key_invalid') ||
      msg.includes('not_found')
    );
  };

  // Server-side live connection check for Gemini Live Mode (uses server env secret only)
  app.post('/api/assistant/test', async (_req, res) => {
    if (!liveModeApiKey) {
      res.status(503).json({
        ok: false,
        code: 'MISSING_KEY',
        error:
          'Chưa cấu hình biến môi trường LIVE_MODE_API_KEY hoặc GEMINI_API_KEY trong Settings > Secrets.',
      });
      return;
    }

    const startedAt = Date.now();
    try {
      let outputText = '';
      let usedModel = 'gemini-3.5-flash-lite';
      let usedProvider: 'vertex-express' | 'gemini-api' = isLiveModeVertexExpress
        ? 'vertex-express'
        : 'gemini-api';

      const runDefaultPing = async () => {
        usedModel = 'gemini-3.5-flash-lite';
        usedProvider = 'gemini-api';
        const ping = await ai.interactions.create({
          model: usedModel,
          input: 'Trả lời đúng 1 từ: OK',
          generation_config: {
            thinking_level: 'minimal',
            max_output_tokens: 16,
          },
          store: false,
        });
        return String(ping.output_text || '').trim();
      };

      try {
        if (liveAi !== ai && isLiveKeyOnCooldown() && defaultGeminiApiKey) {
          outputText = await runDefaultPing();
        } else if (isLiveModeVertexExpress) {
          usedModel = 'gemini-2.5-flash-lite';
          const ping = await liveAi.models.generateContent({
            model: usedModel,
            contents: 'Trả lời đúng 1 từ: OK',
            config: {
              thinkingConfig: {thinkingBudget: 0},
              maxOutputTokens: 16,
            },
          });
          outputText = String(ping.text || '').trim();
        } else {
          const ping = await liveAi.interactions.create(
            {
              model: usedModel,
              input: 'Trả lời đúng 1 từ: OK',
              generation_config: {
                thinking_level: 'minimal',
                max_output_tokens: 16,
              },
              store: false,
            },
            {maxRetries: 0}
          );
          outputText = String(ping.output_text || '').trim();
        }
      } catch (liveErr) {
        if (shouldFallbackToDefaultKey(liveErr)) {
          markLiveKeyCooldown();
          console.warn(
            '[/api/assistant/test] LIVE_MODE_API_KEY rejected, cooling down 10m & using GEMINI_API_KEY'
          );
          outputText = await runDefaultPing();
        } else {
          throw liveErr;
        }
      }

      const latencyMs = Date.now() - startedAt;
      if (!outputText) {
        res.status(502).json({
          ok: false,
          code: 'EMPTY_RESPONSE',
          error: 'Gemini AI không trả về nội dung phản hồi.',
        });
        return;
      }

      res.json({
        ok: true,
        model: usedModel,
        provider: usedProvider,
        latencyMs,
      });
    } catch (err) {
      console.error('[/api/assistant/test] error:', err);
      const classified = classifyGeminiError(err);
      res.status(classified.httpStatus).json({
        ok: false,
        code: classified.code,
        error: classified.error,
      });
    }
  });

  app.post('/api/assistant', async (req, res) => {
    try {
      const {
        message,
        history = [],
        preferredVehicle = 'car',
        customLocations = [],
        coordOverrides = {},
        hasUserPosition = false,
        userOrigin = null,
        aiKnowledge = '',
        strictTopicLock = true,
      } = req.body ?? {};

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({error: 'Vui lòng nhập hoặc nói câu hỏi du lịch.'});
        return;
      }

      if (!liveModeApiKey) {
        res.status(503).json({
          code: 'MISSING_KEY',
          error:
            'Dịch vụ AI chưa sẵn sàng (chưa cấu hình LIVE_MODE_API_KEY hoặc GEMINI_API_KEY trong Settings > Secrets).',
        });
        return;
      }

      const safeOverrides: Record<string, {lat: number; lng: number}> = {};
      if (coordOverrides && typeof coordOverrides === 'object' && !Array.isArray(coordOverrides)) {
        for (const [k, v] of Object.entries(coordOverrides as Record<string, unknown>)) {
          if (v && typeof v === 'object') {
            const lat = Number((v as {lat?: unknown}).lat);
            const lng = Number((v as {lng?: unknown}).lng);
            if (
              Number.isFinite(lat) &&
              Number.isFinite(lng) &&
              lat >= -90 &&
              lat <= 90 &&
              lng >= -180 &&
              lng <= 180
            ) {
              safeOverrides[k] = {lat, lng};
            }
          }
        }
      }

      const safeAiKnowledge =
        typeof aiKnowledge === 'string' ? aiKnowledge.trim().slice(0, 60000) : '';
      const safeStrictTopicLock =
        typeof strictTopicLock === 'boolean' ? strictTopicLock : true;

      // Resolve actual origin coordinates (live GPS/Kiosk if available, else Dong Van Town Center)
      let originCoords: [number, number] = [105.3627, 23.2768];
      let originLabelVi = 'trung tâm thị trấn Đồng Văn';
      let originLabelEn = 'Dong Van Town center';
      if (userOrigin && typeof userOrigin === 'object') {
        const uLat = Number((userOrigin as {lat?: unknown}).lat);
        const uLng = Number((userOrigin as {lng?: unknown}).lng);
        if (
          Number.isFinite(uLat) &&
          Number.isFinite(uLng) &&
          uLat >= -90 &&
          uLat <= 90 &&
          uLng >= -180 &&
          uLng <= 180
        ) {
          originCoords = [uLng, uLat];
          originLabelVi = 'vị trí đang đứng của bạn';
          originLabelEn = 'your current location';
        }
      }

      const validIncoming = applyCoordOverrides(sanitizeCustomLocations(customLocations), safeOverrides);
      const mergedById = new Map<string, DongVanLocation>();
      for (const incoming of validIncoming) {
        const existing = mergedById.get(incoming.id);
        if (existing) {
          mergedById.set(incoming.id, {
            ...existing,
            ...incoming,
            aliases: Array.from(new Set([...existing.aliases, ...incoming.aliases])),
            description: incoming.description || existing.description,
            isFeatured: Boolean(existing.isFeatured || incoming.isFeatured),
          });
        } else {
          mergedById.set(incoming.id, incoming);
        }
      }
      const allLocations = Array.from(mergedById.values());
      const systemInstruction = buildSystemInstruction(
        allLocations,
        originCoords,
        originLabelVi,
        originLabelEn,
        safeAiKnowledge,
        safeStrictTopicLock
      );

      // Pre-compute exact OSRM road distance & travel time for any location mentioned in the query
      const matchedInQuery = findMatchingLocationsInQuery(message.trim(), allLocations);
      const osrmMetricsByTargetId = new Map<
        string,
        {distanceKm: number; durationMinCar: number; durationMinMotorbike: number}
      >();
      let osrmFactsBlock = '';
      if (matchedInQuery.length > 0) {
        const targetsToMeasure = matchedInQuery.slice(0, 2);
        const measuredLines = await Promise.all(
          targetsToMeasure.map(async (target) => {
            const summary = await resolveOsrmRoute(
              [originCoords, [target.lng, target.lat]],
              [originLabelVi, target.id],
              1000
            );
            osrmMetricsByTargetId.set(target.id, summary);
            const highlightSnippet = [target.description, target.roadNotesVi]
              .filter(Boolean)
              .join(' — ')
              .slice(0, 200);
            return `- ${target.name} ("${target.id}"): cách ${originLabelVi} ${summary.distanceKm} km (khoảng ${summary.durationMinCar} phút đi ô tô / ${summary.durationMinMotorbike} phút đi xe máy). Điểm nổi bật: ${highlightSnippet || 'điểm dừng chân nổi tiếng tại Đồng Văn'}.`;
          })
        );
        osrmFactsBlock = `THÔNG SỐ ĐƯỜNG BỘ THỰC TẾ (OSRM) & NÉT ĐẶC SẮC:\n${measuredLines.join('\n')}\n`;
      }

      const trimmedHistory = Array.isArray(history) ? history.slice(-4) : [];
      const historyContext =
        trimmedHistory.length > 0
          ? `Hội thoại trước:\n${trimmedHistory
              .map(
                (h) =>
                  `${h.role === 'user' ? 'Khách' : 'HDV'}: ${String(h.text || '').slice(0, 140)}`
              )
              .join('\n')}\n`
          : '';

      const promptInput = `${osrmFactsBlock}${historyContext}Phương tiện: ${preferredVehicle === 'motorbike' ? 'xe máy' : 'ô tô'}. Khách hỏi: "${message.trim()}"`;

      const runDefaultAssistant = async () => {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: promptInput,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'minimal',
            max_output_tokens: 240,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ASSISTANT_SCHEMA,
          },
          store: false,
        });
        return interaction.output_text?.trim() || '';
      };

      let rawText = '';
      try {
        if (liveAi !== ai && isLiveKeyOnCooldown() && defaultGeminiApiKey) {
          rawText = await runDefaultAssistant();
        } else if (isLiveModeVertexExpress) {
          const result = await liveAi.models.generateContent({
            model: 'gemini-2.5-flash-lite',
            contents: promptInput,
            config: {
              systemInstruction,
              thinkingConfig: {thinkingBudget: 0},
              maxOutputTokens: 260,
              responseMimeType: 'application/json',
              responseJsonSchema: ASSISTANT_SCHEMA,
            },
          });
          rawText = String(result.text || '').trim();
        } else {
          const interaction = await liveAi.interactions.create(
            {
              model: 'gemini-3.5-flash-lite',
              input: promptInput,
              system_instruction: systemInstruction,
              generation_config: {
                thinking_level: 'minimal',
                max_output_tokens: 240,
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: ASSISTANT_SCHEMA,
              },
              store: false,
            },
            {maxRetries: 0}
          );
          rawText = interaction.output_text?.trim() || '';
        }
      } catch (liveErr) {
        if (shouldFallbackToDefaultKey(liveErr)) {
          markLiveKeyCooldown();
          console.warn(
            '[/api/assistant] LIVE_MODE_API_KEY rejected, cooling down 10m & using GEMINI_API_KEY'
          );
          rawText = await runDefaultAssistant();
        } else {
          throw liveErr;
        }
      }

      if (!rawText) {
        res.status(502).json({
          code: 'EMPTY_RESPONSE',
          error: 'Không nhận được phản hồi từ trợ lý AI. Vui lòng thử lại.',
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      const replyLanguage: 'vi-VN' | 'en-US' = parsed.language === 'en-US' ? 'en-US' : 'vi-VN';
      let replyText = String(parsed.reply_text || '').trim();
      const map_action = sanitizeAndEnforceAutoRoute(
        parsed.map_action,
        message.trim(),
        replyText,
        allLocations,
        preferredVehicle,
        Boolean(hasUserPosition)
      );

      // Guarantee full 2-3 sentence narration whenever routing to a known destination (never curt)
      if (map_action.action === 'draw_route' && map_action.to_id) {
        const destLoc = allLocations.find((l) => l.id === map_action.to_id);
        const wordCount = replyText.split(/\s+/).filter(Boolean).length;
        if (destLoc && wordCount < 20) {
          const metrics =
            osrmMetricsByTargetId.get(destLoc.id) ||
            (await resolveOsrmRoute(
              [originCoords, [destLoc.lng, destLoc.lat]],
              [originLabelVi, destLoc.id],
              1800
            ));
          const isMotorbike = map_action.vehicle === 'motorbike';
          const mins = isMotorbike ? metrics.durationMinMotorbike : metrics.durationMinCar;
          const descClean = (destLoc.description || '').trim().replace(/\.+$/, '');
          if (replyLanguage === 'en-US') {
            const nameEn = destLoc.nameEn || destLoc.name;
            const vehicleLabel = isMotorbike ? 'motorbike' : 'car';
            const highlight = descClean
              ? `${descClean}.`
              : 'It is a popular stop on the Dong Van Karst Plateau known for memorable local experiences.';
            replyText = `${nameEn} is about ${metrics.distanceKm} km from ${originLabelEn}, taking roughly ${mins} minutes by ${vehicleLabel}. ${highlight} I've displayed the route and QR code on screen for you.`;
          } else {
            const vehicleLabel = isMotorbike ? 'xe máy' : 'ô tô';
            const highlight = descClean
              ? `${descClean}.`
              : 'Đây là điểm dừng chân nổi bật tại Cao nguyên đá Đồng Văn rất đáng ghé thăm.';
            replyText = `Từ ${originLabelVi} đến ${destLoc.name} dài khoảng ${metrics.distanceKm} km, mất chừng ${mins} phút đi ${vehicleLabel}. ${highlight} Mình đã vẽ sẵn lộ trình và hiện mã QR trên màn hình để bạn tiện theo dõi nhé.`;
          }
        }
      }

      res.json({
        reply_text: replyText,
        language: replyLanguage,
        highlight_tip: String(parsed.highlight_tip || '').trim(),
        map_action,
      });
    } catch (err) {
      console.error('[/api/assistant] error:', err);
      const classified = classifyGeminiError(err);
      res.status(classified.httpStatus).json({
        code: classified.code,
        error: classified.error,
      });
    }
  });

  // Pack raw signed 16-bit little-endian mono PCM (24kHz) into a standard 44-byte RIFF/WAVE buffer
  const wrapPcm16MonoToWav = (
    pcmBuffer: Buffer,
    sampleRate = 24000,
    numChannels = 1,
    bitsPerSample = 16
  ): Buffer => {
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const dataSize = pcmBuffer.length;
    const header = Buffer.alloc(44);

    header.write('RIFF', 0, 4, 'ascii');
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8, 4, 'ascii');
    header.write('fmt ', 12, 4, 'ascii');
    header.writeUInt32LE(16, 16); // PCM fmt chunk size
    header.writeUInt16LE(1, 20); // AudioFormat = 1 (Linear PCM)
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 4, 'ascii');
    header.writeUInt32LE(dataSize, 40);

    return Buffer.concat([header, pcmBuffer]);
  };

  const ensurePlayableWav = (rawBase64: string, rawMimeType?: string) => {
    const rawBuf = Buffer.from(rawBase64, 'base64');
    const alreadyWav =
      rawBuf.length >= 12 &&
      rawBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      rawBuf.subarray(8, 12).toString('ascii') === 'WAVE';

    if (alreadyWav) {
      return {
        audioBase64: rawBase64,
        mimeType: 'audio/wav',
        sampleRate: 24000,
        wrappedFromPcm: false,
      };
    }

    const rateMatch = String(rawMimeType || '').match(/rate=(\d+)/i);
    const parsedRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const sampleRate =
      Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000 ? parsedRate : 24000;

    const wavBuf = wrapPcm16MonoToWav(rawBuf, sampleRate, 1, 16);
    return {
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      sampleRate,
      wrappedFromPcm: true,
    };
  };

  // In-memory LRU cache for synthesized WAV audio (saves TTS quota & makes repeat Kiosk phrases instant)
  interface CachedTtsEntry {
    audioBase64: string;
    mimeType: string;
    sampleRate: number;
    wrappedFromPcm: boolean;
    model: string;
    voice: string;
  }
  const ttsCache = new Map<string, CachedTtsEntry>();
  const TTS_CACHE_MAX = 120;

  // Gemini AI TTS endpoint using high-throughput gemini-3.8-flash-lite-tts (native 24kHz WAV)
  // with Northern Vietnamese (Hanoi) female voice styling, automatic failover, and 120-entry LRU cache
  app.post('/api/tts', async (req, res) => {
    try {
      const {text, language = 'vi-VN', voice = 'Aoede'} = req.body ?? {};
      const cleanText = typeof text === 'string' ? text.trim().slice(0, 800) : '';
      if (!cleanText) {
        res.status(400).json({
          code: 'MISSING_TEXT',
          error: 'Thiếu nội dung văn bản để tạo giọng đọc Gemini TTS.',
        });
        return;
      }

      if (!liveModeApiKey && !defaultGeminiApiKey) {
        res.status(503).json({
          code: 'MISSING_KEY',
          error:
            'Chưa cấu hình LIVE_MODE_API_KEY hoặc GEMINI_API_KEY trong Settings > Secrets nên không thể gọi Gemini TTS.',
        });
        return;
      }

      const speechLang = language === 'en-US' ? 'en-US' : 'vi-VN';
      const allowedVoices = new Set(['Aoede', 'Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
      const selectedVoice = allowedVoices.has(voice) ? String(voice) : 'Aoede';

      const cacheKey = `${speechLang}|${selectedVoice}|${cleanText.toLowerCase()}`;
      const cached = ttsCache.get(cacheKey);
      if (cached) {
        // Refresh LRU recency
        ttsCache.delete(cacheKey);
        ttsCache.set(cacheKey, cached);
        res.json(cached);
        return;
      }

      const hanoiFemaleStyle =
        'Đọc bằng giọng nữ miền Bắc (Hà Nội) chuẩn, nhẹ nhàng, thân thiện, truyền cảm, tốc độ tự nhiên hơi nhanh nhẹn, phát âm chuẩn Hà Nội, tuyệt đối không đọc giọng miền Nam';
      const stylePrompt =
        speechLang === 'en-US'
          ? 'Warm, friendly, lively, clear female tour guide speaking at a natural brisk pace'
          : hanoiFemaleStyle;

      const synthesizeInteractionTts = async (
        client: GoogleGenAI,
        model: string,
        voiceName: string
      ) => {
        const interaction = await client.interactions.create(
          {
            model,
            input: [
              {
                type: 'text',
                text: cleanText,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: stylePrompt,
                  },
                ],
              },
            ],
            response_format: {type: 'audio'},
            generation_config: {
              speech_config: [
                {
                  language: speechLang,
                  voice: voiceName,
                },
              ],
            },
            store: false,
          },
          {maxRetries: 0}
        );
        return interaction.output_audio;
      };

      const synthesizeLegacyPreviewTts = async (client: GoogleGenAI, voiceName: string) => {
        const directedPrompt =
          speechLang === 'en-US'
            ? `Speak in a warm, friendly, lively female tour-guide voice at a natural brisk pace: "${cleanText}"`
            : `Đọc bằng giọng nữ miền Bắc (Hà Nội) chuẩn, nhẹ nhàng, thân thiện, truyền cảm, tốc độ tự nhiên (hơi nhanh nhẹn), tuyệt đối không đọc giọng miền Nam: "${cleanText}"`;
        const resp = await client.models.generateContent({
          model: 'gemini-2.5-flash-preview-tts',
          contents: [{parts: [{text: directedPrompt}]}],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {voiceName},
              },
            },
          },
        });
        const parts = resp.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find(
          (p) => Boolean(p?.inlineData?.data) && typeof p?.inlineData?.data === 'string'
        );
        return audioPart?.inlineData
          ? {data: audioPart.inlineData.data, mime_type: audioPart.inlineData.mimeType}
          : undefined;
      };

      const callWithClientFallback = async (model: string, voiceName: string) => {
        const isLegacy = model === 'gemini-2.5-flash-preview-tts';
        const runOnClient = (client: GoogleGenAI) =>
          isLegacy
            ? synthesizeLegacyPreviewTts(client, voiceName)
            : synthesizeInteractionTts(client, model, voiceName);
        const primaryClient = isLegacy
          ? liveAi !== ai && !isLiveKeyOnCooldown()
            ? liveAi
            : legacyTtsAi
          : liveAudioAi;
        const fallbackClient = isLegacy ? legacyTtsAi : audioAi;
        try {
          return await runOnClient(primaryClient);
        } catch (err) {
          if (primaryClient !== fallbackClient && shouldFallbackToDefaultKey(err)) {
            console.warn('[/api/tts] LIVE_MODE_API_KEY rejected, falling back to GEMINI_API_KEY');
            return await runOnClient(fallbackClient);
          }
          throw err;
        }
      };

      const quotaFallbackNotice =
        speechLang === 'en-US'
          ? 'Gemini TTS daily free-tier quota reached (10/day). Using built-in female voice — select a billing-enabled key in Settings > Secrets for unlimited Gemini AI voice.'
          : 'Hạn mức miễn phí Gemini TTS trong ngày đã hết (10 lượt/ngày). Đang đọc bằng giọng nữ Hà Nội dự phòng — chọn API key có bật thanh toán trong Settings > Secrets để dùng không giới hạn.';

      const allTtsModels = [
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts',
        'gemini-2.5-flash-preview-tts',
      ];
      const nowMs = Date.now();
      const readyModels = allTtsModels.filter(
        (m) => (ttsModelCooldownUntil.get(m) ?? 0) <= nowMs
      );

      // Zero-latency bypass when all Gemini TTS models are already on daily-quota cooldown
      if (readyModels.length === 0) {
        res.json({
          fallbackToBrowser: true,
          code: 'RESOURCE_EXHAUSTED',
          notice: quotaFallbackNotice,
        });
        return;
      }

      const voicesToTry = selectedVoice === 'Kore' ? ['Kore'] : [selectedVoice, 'Kore'];

      let outputAudio: {data?: string; mime_type?: string} | undefined;
      let usedModel = readyModels[0];
      let usedVoice = selectedVoice;
      let lastError: unknown = null;
      let sawQuotaExhausted = false;

      for (const model of readyModels) {
        let modelQuotaOrMissing = false;
        for (const v of voicesToTry) {
          try {
            const candidate = await callWithClientFallback(model, v);
            if (candidate?.data) {
              outputAudio = candidate;
              usedModel = model;
              usedVoice = v;
              break;
            }
          } catch (err) {
            lastError = err;
            const status = Number(
              (err as {status?: number; statusCode?: number})?.status ||
                (err as {statusCode?: number})?.statusCode ||
                0
            );
            const msg = String((err as {message?: string})?.message || '').toLowerCase();
            if (
              status === 429 ||
              msg.includes('resource_exhausted') ||
              msg.includes('rate limit') ||
              msg.includes('quota')
            ) {
              modelQuotaOrMissing = true;
              sawQuotaExhausted = true;
              ttsModelCooldownUntil.set(model, Date.now() + 30 * 60_000);
              break;
            }
            if (status === 404 || msg.includes('not_found')) {
              modelQuotaOrMissing = true;
              ttsModelCooldownUntil.set(model, Date.now() + 10 * 60_000);
              break;
            }
          }
        }
        if (outputAudio?.data) break;
        if (!modelQuotaOrMissing && lastError) {
          // Non-quota/404 error (e.g., invalid key): no need to retry secondary model
          break;
        }
      }

      if (!outputAudio?.data) {
        if (sawQuotaExhausted) {
          console.warn(
            '[/api/tts] All Gemini TTS models reached Free Tier quota (429); instructing client to use Northern Vietnamese browser voice.'
          );
          res.json({
            fallbackToBrowser: true,
            code: 'RESOURCE_EXHAUSTED',
            notice: quotaFallbackNotice,
          });
          return;
        }
        if (lastError) {
          throw lastError;
        }
        res.status(502).json({
          code: 'EMPTY_AUDIO',
          error: `Gemini TTS (${usedModel}) không trả về dữ liệu âm thanh.`,
        });
        return;
      }

      const packaged = ensurePlayableWav(outputAudio.data, outputAudio.mime_type);
      const payload: CachedTtsEntry = {
        audioBase64: packaged.audioBase64,
        mimeType: packaged.mimeType,
        sampleRate: packaged.sampleRate,
        wrappedFromPcm: packaged.wrappedFromPcm,
        model: usedModel,
        voice: usedVoice,
      };

      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) ttsCache.delete(oldestKey);
      }
      ttsCache.set(cacheKey, payload);

      res.json(payload);
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (classified.code === 'RESOURCE_EXHAUSTED') {
        console.warn('[/api/tts] Gemini TTS quota exceeded (429); switching to browser voice.');
        res.json({
          fallbackToBrowser: true,
          code: 'RESOURCE_EXHAUSTED',
          notice:
            'Hạn mức miễn phí Gemini TTS trong ngày đã hết. Đang đọc bằng giọng nữ Hà Nội dự phòng — chọn API key có bật thanh toán trong Settings > Secrets để mở rộng hạn mức.',
        });
        return;
      }
      console.error('[/api/tts] Gemini TTS error:', err);
      const detail = err instanceof Error ? err.message : String(err);
      res.status(classified.httpStatus).json({
        code: classified.code,
        error: `Lỗi Gemini TTS: ${classified.error}${
          detail && classified.code === 'UPSTREAM_ERROR' ? ` (${detail.slice(0, 140)})` : ''
        }`,
      });
    }
  });

  // OSRM Public API real mountain road routing supporting BOTH default stop IDs and arbitrary custom coordinates
  app.get('/api/route', async (req, res) => {
    const coordsParam = String(req.query.coords || '').trim();
    const stopsParam = String(req.query.stops || '').trim();

    let stopCoords: [number, number][] = parseCoordsQuery(coordsParam);
    let stopIds = stopsParam
      ? stopsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    if (stopCoords.length < 2 && stopIds.length >= 2) {
      const resolved = stopIds
        .map((id) => DEFAULT_LOCATIONS_BY_ID[id])
        .filter((l): l is DongVanLocation => Boolean(l));
      stopIds = resolved.map((l) => l.id);
      stopCoords = resolved.map((l) => [l.lng, l.lat]);
    }

    if (stopCoords.length < 2) {
      res.status(400).json({error: 'At least 2 valid coordinate stops are required'});
      return;
    }

    const payload = await resolveOsrmRoute(stopCoords, stopIds, 5500);
    res.json(payload);
  });

  // Coordinate Audit & Auto-Normalization via Goong REST API (Place/Geocode) with OSM Nominatim fallback
  app.post('/api/geocode-normalize', async (req, res) => {
    const rawLocations = Array.isArray(req.body?.locations) ? req.body.locations : [];
    const goongRestKey =
      typeof req.body?.goongRestKey === 'string' ? req.body.goongRestKey.trim().slice(0, 128) : '';
    const lookupOnline = req.body?.lookupOnline !== false;

    const items = rawLocations.slice(0, 60).map((item: Record<string, unknown>) => ({
      id: typeof item?.id === 'string' ? item.id.trim().slice(0, 80) : '',
      name: typeof item?.name === 'string' ? item.name.trim().slice(0, 140) : '',
      lat: Number(item?.lat),
      lng: Number(item?.lng),
    })).filter((it: {id: string; name: string}) => Boolean(it.id && it.name));

    const isInDongVanPlateau = (lat: number, lng: number) =>
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= 22.65 &&
      lat <= 23.65 &&
      lng >= 104.75 &&
      lng <= 105.85;

    let goongRestUsed = false;
    let goongRestUnauthorized = false;

    const lookupViaGoong = async (
      name: string
    ): Promise<{lat: number; lng: number; label: string; source: 'goong'} | null> => {
      if (!goongRestKey || goongRestUnauthorized) return null;
      const query = `${name}, Đồng Văn, Hà Giang`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        // 1) Try Goong Place AutoComplete -> Place Detail for exact POI rooftop coordinates
        const acUrl = `https://rsapi.goong.io/Place/AutoComplete?api_key=${encodeURIComponent(
          goongRestKey
        )}&input=${encodeURIComponent(query)}&location=23.2768,105.3627&radius=40`;
        const acRes = await fetch(acUrl, {signal: controller.signal});
        if (acRes.status === 401 || acRes.status === 403) {
          goongRestUnauthorized = true;
          return null;
        }
        if (acRes.ok) {
          goongRestUsed = true;
          const acJson = (await acRes.json()) as {
            predictions?: Array<{place_id?: string; description?: string}>;
          };
          const firstPlaceId = acJson?.predictions?.[0]?.place_id;
          if (firstPlaceId) {
            const detailUrl = `https://rsapi.goong.io/Place/Detail?place_id=${encodeURIComponent(
              firstPlaceId
            )}&api_key=${encodeURIComponent(goongRestKey)}`;
            const detRes = await fetch(detailUrl, {signal: controller.signal});
            if (detRes.ok) {
              const detJson = (await detRes.json()) as {
                result?: {
                  name?: string;
                  formatted_address?: string;
                  geometry?: {location?: {lat?: number; lng?: number}};
                };
              };
              const lat = Number(detJson?.result?.geometry?.location?.lat);
              const lng = Number(detJson?.result?.geometry?.location?.lng);
              if (isInDongVanPlateau(lat, lng)) {
                return {
                  lat: Number(lat.toFixed(6)),
                  lng: Number(lng.toFixed(6)),
                  label: detJson?.result?.name || detJson?.result?.formatted_address || name,
                  source: 'goong',
                };
              }
            }
          }
        }

        // 2) Fallback to Goong Geocode endpoint
        const geoUrl = `https://rsapi.goong.io/geocode?address=${encodeURIComponent(
          query
        )}&api_key=${encodeURIComponent(goongRestKey)}`;
        const geoRes = await fetch(geoUrl, {signal: controller.signal});
        if (geoRes.status === 401 || geoRes.status === 403) {
          goongRestUnauthorized = true;
          return null;
        }
        if (geoRes.ok) {
          goongRestUsed = true;
          const geoJson = (await geoRes.json()) as {
            results?: Array<{
              formatted_address?: string;
              geometry?: {location?: {lat?: number; lng?: number}};
            }>;
          };
          const first = geoJson?.results?.[0];
          const lat = Number(first?.geometry?.location?.lat);
          const lng = Number(first?.geometry?.location?.lng);
          if (isInDongVanPlateau(lat, lng)) {
            return {
              lat: Number(lat.toFixed(6)),
              lng: Number(lng.toFixed(6)),
              label: first?.formatted_address || name,
              source: 'goong',
            };
          }
        }
      } catch {
        // timeout or network failure
      } finally {
        clearTimeout(timer);
      }
      return null;
    };

    const lookupViaNominatim = async (
      name: string
    ): Promise<{lat: number; lng: number; label: string; source: 'osm'} | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=vn&viewbox=105.00,23.50,105.65,23.00&bounded=1&q=${encodeURIComponent(
          `${name}, Đồng Văn, Hà Giang`
        )}`;
        const r = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'DongVanGuideKiosk/1.0 (contact@dongvanguide.local)',
            Accept: 'application/json',
          },
        });
        if (!r.ok) return null;
        const arr = (await r.json()) as Array<{lat?: string; lon?: string; display_name?: string}>;
        const first = arr?.[0];
        if (!first) return null;
        const lat = Number(first.lat);
        const lng = Number(first.lon);
        if (isInDongVanPlateau(lat, lng)) {
          return {
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            label: String(first.display_name || name).split(',').slice(0, 2).join(', '),
            source: 'osm',
          };
        }
      } catch {
        // ignore network/abort
      } finally {
        clearTimeout(timer);
      }
      return null;
    };

    type AuditStatus = 'valid' | 'swapped' | 'invalid' | 'drift';
    interface AuditItemResult {
      id: string;
      name: string;
      currentLat: number;
      currentLng: number;
      status: AuditStatus;
      suggestedLat?: number;
      suggestedLng?: number;
      driftMeters?: number;
      source?: 'format-fix' | 'goong' | 'osm';
      matchedLabel?: string;
    }

    const results: AuditItemResult[] = [];
    const concurrency = goongRestKey ? 4 : 2;
    let cursor = 0;

    const worker = async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        const it = items[idx];

        // 1) Check swapped lat/lng (very common bug: lat ~ 105.x, lng ~ 23.x)
        if (!isInDongVanPlateau(it.lat, it.lng) && isInDongVanPlateau(it.lng, it.lat)) {
          results[idx] = {
            id: it.id,
            name: it.name,
            currentLat: it.lat,
            currentLng: it.lng,
            status: 'swapped',
            suggestedLat: Number(it.lng.toFixed(6)),
            suggestedLng: Number(it.lat.toFixed(6)),
            source: 'format-fix',
            matchedLabel: 'Đảo ngược vĩ độ / kinh độ (lat ↔ lng)',
          };
          continue;
        }

        const currentlyValid = isInDongVanPlateau(it.lat, it.lng);

        // 2) Online coordinate verification via Goong REST API (or OSM Nominatim fallback)
        let match: {lat: number; lng: number; label: string; source: 'goong' | 'osm'} | null = null;
        if (lookupOnline) {
          match = await lookupViaGoong(it.name);
          if (!match) {
            match = await lookupViaNominatim(it.name);
          }
        }

        if (!currentlyValid) {
          results[idx] = {
            id: it.id,
            name: it.name,
            currentLat: it.lat,
            currentLng: it.lng,
            status: 'invalid',
            suggestedLat: match?.lat,
            suggestedLng: match?.lng,
            source: match?.source,
            matchedLabel: match?.label,
          };
          continue;
        }

        if (match) {
          const driftMeters = Math.round(
            haversineKm([it.lng, it.lat], [match.lng, match.lat]) * 1000
          );
          if (driftMeters >= 35) {
            results[idx] = {
              id: it.id,
              name: it.name,
              currentLat: it.lat,
              currentLng: it.lng,
              status: 'drift',
              suggestedLat: match.lat,
              suggestedLng: match.lng,
              driftMeters,
              source: match.source,
              matchedLabel: match.label,
            };
            continue;
          }
        }

        results[idx] = {
          id: it.id,
          name: it.name,
          currentLat: it.lat,
          currentLng: it.lng,
          status: 'valid',
          source: match?.source,
          matchedLabel: match?.label,
        };
      }
    };

    await Promise.all(Array.from({length: Math.min(concurrency, items.length || 1)}, () => worker()));

    const validCount = results.filter((r) => r.status === 'valid').length;
    const fixableCount = results.filter(
      (r) => r.status !== 'valid' && Number.isFinite(r.suggestedLat) && Number.isFinite(r.suggestedLng)
    ).length;

    res.json({
      results,
      summary: {
        total: results.length,
        validCount,
        fixableCount,
        goongRestUsed,
        goongRestUnauthorized,
      },
    });
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: hmrDisabled ? true : {server: httpServer},
        ws: hmrDisabled ? false : {server: httpServer},
        hmr: hmrDisabled ? false : {server: httpServer},
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });

    // When HMR is disabled, Vite 8's built-in /@vite/client still tries to open a
    // WebSocket on port 24678 and throws "Cannot read properties of undefined (reading 'send')".
    // Serve a clean no-op HMR shim that preserves CSS injection (updateStyle / removeStyle).
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.parentNode?.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Đồng Văn Guide server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
