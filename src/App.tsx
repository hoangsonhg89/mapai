import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {DongVanMap} from './components/DongVanMap';
import {AssistantPanel} from './components/AssistantPanel';
import {KioskQrCard} from './components/KioskQrCard';
import {QrDirectionsModal} from './components/QrDirectionsModal';
import {SettingsModal} from './components/SettingsModal';
import {OfflineIndicator} from './components/PWAInstallButton';
import {useSpeechEngine} from './hooks/useSpeechEngine';
import {useUserLocation} from './hooks/useUserLocation';
import {
  type CoordOverrideMap,
  DEFAULT_LOCATIONS,
  FALLBACK_ORIGIN_ID,
  findMatchingLocationsInQuery,
  isVirtualOriginId,
  loadCoordOverrides,
  loadCustomLocations,
  saveCoordOverrides,
  saveCustomLocations,
  USER_ORIGIN_ID,
} from './data/locations';
import {fetchDongVanRoute} from './utils/routeUtils';
import {loadGoongApiKey, saveGoongApiKey} from './utils/goongMapStyle';
import {
  DEFAULT_FIRESTORE_CONFIG_URL,
  loadFirebaseSyncCache,
  mergeDefaultAndFirebaseLocations,
  syncFromFirestoreRest,
} from './utils/firestoreSync';
import type {
  AppLanguage,
  AssistantResponse,
  ChatTurn,
  DongVanLocation,
  FirebaseSyncCache,
  FirebaseSyncStatus,
  KioskSettings,
  MapAction,
  MapPinEditSession,
  RouteData,
} from './types';

const SETTINGS_STORAGE_KEY = 'dongvan_kiosk_settings_v4';
const PREV_SETTINGS_STORAGE_KEY = 'dongvan_kiosk_settings_v3';
const LEGACY_SETTINGS_STORAGE_KEY = 'dongvan_kiosk_settings_v2';
const AI_KNOWLEDGE_STORAGE_KEY = 'dongvan_ai_knowledge_v1';
const KIOSK_IDLE_RESET_MS = 60_000;

const DEFAULT_SETTINGS: KioskSettings = {
  voice: 'Aoede',
  vehicle: 'car',
  basemap: 'street',
  autoSpeak: true,
  ultraFastVoice: false,
  strictTopicLock: true,
  alwaysShowCustomPins: true,
  speechLang: 'vi-VN',
};

const AI_KNOWLEDGE_MAX_CHARS = 60_000;

function loadInitialAiKnowledge(): string {
  try {
    return (localStorage.getItem(AI_KNOWLEDGE_STORAGE_KEY) || '').slice(0, AI_KNOWLEDGE_MAX_CHARS);
  } catch {
    return '';
  }
}

const WELCOME_SUBTITLE: Record<AppLanguage, string> = {
  'vi-VN': 'Nói tên địa điểm tại Đồng Văn để tôi tự động chỉ đường ngay.',
  'en-US': 'Say any destination in Dong Van for instant directions.',
};

function loadInitialSettings(): KioskSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<KioskSettings> & {basemap?: string};
      const safeBasemap = parsed.basemap === 'satellite' ? 'satellite' : 'street';
      return {...DEFAULT_SETTINGS, ...parsed, basemap: safeBasemap};
    }
    const prevRaw = localStorage.getItem(PREV_SETTINGS_STORAGE_KEY);
    if (prevRaw) {
      const parsed = JSON.parse(prevRaw) as Partial<KioskSettings> & {basemap?: string};
      const safeBasemap = parsed.basemap === 'satellite' ? 'satellite' : 'street';
      // Upgrade existing v3 users to Gemini AI TTS (ultraFastVoice: false) by default
      return {...DEFAULT_SETTINGS, ...parsed, basemap: safeBasemap, ultraFastVoice: false};
    }
    const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<KioskSettings>;
      return {...DEFAULT_SETTINGS, ...parsed, basemap: 'street', ultraFastVoice: false};
    }
    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const [settings, setSettings] = useState<KioskSettings>(loadInitialSettings);
  const [aiKnowledge, setAiKnowledge] = useState<string>(loadInitialAiKnowledge);
  const [goongApiKey, setGoongApiKey] = useState<string>(loadGoongApiKey);
  const [isUsingFallbackBasemap, setIsUsingFallbackBasemap] = useState(false);
  const [customLocations, setCustomLocations] = useState<DongVanLocation[]>(loadCustomLocations);
  const [coordOverrides, setCoordOverrides] = useState<CoordOverrideMap>(loadCoordOverrides);
  const [firebaseCache, setFirebaseCache] = useState<FirebaseSyncCache | null>(
    loadFirebaseSyncCache
  );
  const [firebaseSyncStatus, setFirebaseSyncStatus] = useState<FirebaseSyncStatus>(() => {
    const cached = loadFirebaseSyncCache();
    if (cached && cached.locations.length > 0) {
      return {
        phase: 'cached',
        locationCount: cached.locations.length,
        syncedAt: cached.syncedAt,
        collectionSynced: cached.collectionSynced,
        message: `Đang dùng bản sao cục bộ (${cached.locations.length} địa điểm từ Firebase). Đang kiểm tra cập nhật...`,
      };
    }
    return {
      phase: 'idle',
      locationCount: 0,
      syncedAt: null,
      collectionSynced: false,
      message: 'Đang kết nối Firebase Firestore...',
    };
  });
  const hasAutoSyncedFirebaseRef = useRef(false);
  const activeQueryIdRef = useRef(0);
  const activeAssistantAbortRef = useRef<AbortController | null>(null);
  const voiceSyncFallbackTimerRef = useRef<number | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [subtitleText, setSubtitleText] = useState(WELCOME_SUBTITLE[settings.speechLang]);
  const [isThinking, setIsThinking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live Mode is ON by default on page load
  const [liveMode, setLiveMode] = useState(true);
  const liveModeRef = useRef(liveMode);
  liveModeRef.current = liveMode;

  // Live GPS + Fixed Kiosk standing position
  const userLocation = useUserLocation();

  // Dynamic active destination & routing state (100% empty on startup)
  const [routeData, setRouteData] = useState<RouteData | null>(null);
  const [routeTriggerKey, setRouteTriggerKey] = useState(0);
  const [focusedLandmarkId, setFocusedLandmarkId] = useState<string | null>(null);
  const [pendingPinIds, setPendingPinIds] = useState<string[]>([]);
  const [flyTriggerKey, setFlyTriggerKey] = useState(0);
  const [overviewTriggerKey, setOverviewTriggerKey] = useState(0);
  const [pinEditSession, setPinEditSession] = useState<MapPinEditSession | null>(null);

  // Modals
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'locations' | 'ai-data'>('general');

  const isEnglish = settings.speechLang === 'en-US';

  // Hidden knowledge base of all locations (Firebase-priority merged with Defaults + Local Custom)
  const resolvedDefaultLocations = useMemo(
    () =>
      mergeDefaultAndFirebaseLocations(
        DEFAULT_LOCATIONS,
        firebaseCache?.locations ?? [],
        coordOverrides
      ),
    [firebaseCache, coordOverrides]
  );

  const allLocations = useMemo(
    () => [...resolvedDefaultLocations, ...customLocations],
    [resolvedDefaultLocations, customLocations]
  );

  // Invisible routing origin lookup (never added to allLocations, Settings, or map pins)
  const locationsById = useMemo<Record<string, DongVanLocation>>(() => {
    const map: Record<string, DongVanLocation> = Object.fromEntries(
      allLocations.map((l) => [l.id, l])
    );
    map[FALLBACK_ORIGIN_ID] = {
      id: FALLBACK_ORIGIN_ID,
      name: 'Trung tâm Đồng Văn',
      nameEn: 'Dong Van Town Center',
      shortName: 'Trung tâm Đồng Văn',
      aliases: [],
      lat: 23.2768,
      lng: 105.3627,
      description: 'Tọa độ xuất phát mặc định tại trung tâm thị trấn Đồng Văn khi chưa có GPS.',
    };
    if (userLocation.activePosition) {
      const isKiosk = userLocation.activePosition.source === 'kiosk';
      map[USER_ORIGIN_ID] = {
        id: USER_ORIGIN_ID,
        name: isKiosk ? 'Vị trí Kiosk hiện tại' : 'Vị trí của bạn',
        nameEn: isKiosk ? 'Kiosk Position' : 'Your Location',
        shortName: isKiosk ? 'Vị trí Kiosk' : 'Vị trí của bạn',
        aliases: [],
        lat: userLocation.activePosition.lat,
        lng: userLocation.activePosition.lng,
        description: isKiosk
          ? 'Vị trí đứng cố định của điểm thông tin Kiosk.'
          : 'Tọa độ GPS hiện tại của bạn.',
      };
    }
    return map;
  }, [allLocations, userLocation.activePosition]);

  // Route Focus Mode: active whenever an OSRM route is displayed or being fetched
  const isRouteFocusMode = !pinEditSession && (Boolean(routeData) || pendingPinIds.length > 0);

  // Explicit pins dropped by Live Mode / active route / focus (labels always visible)
  const highlightedLocationIds = useMemo(() => {
    if (pinEditSession) return [];
    if (routeData) {
      const nonOriginStops = routeData.stopIds.filter((id) => !isVirtualOriginId(id));
      const destinationId = nonOriginStops[nonOriginStops.length - 1];
      return destinationId ? [destinationId] : [];
    }
    if (pendingPinIds.length > 0) {
      const nonOriginPending = pendingPinIds.filter((id) => !isVirtualOriginId(id));
      const destinationId = nonOriginPending[nonOriginPending.length - 1];
      return destinationId ? [destinationId] : [];
    }
    if (focusedLandmarkId && !isVirtualOriginId(focusedLandmarkId)) {
      return [focusedLandmarkId];
    }
    return [];
  }, [pinEditSession, routeData, pendingPinIds, focusedLandmarkId]);

  // All pins rendered on map:
  // - During active routing (Route Focus Mode): hide ALL other pins, keep ONLY the single destination pin
  // - Otherwise (standby / overview): display all Firebase, Featured, and Custom glowing pins
  const activeLocationIds = useMemo(() => {
    if (isRouteFocusMode) {
      return [...highlightedLocationIds];
    }

    const ids: string[] = [...highlightedLocationIds];

    if (settings.alwaysShowCustomPins) {
      const seen = new Set(ids);
      for (const loc of allLocations) {
        if (!loc.isFromFirebase && !loc.isFeatured && !loc.isCustom) continue;
        if (pinEditSession?.locationId === loc.id) continue;
        if (!seen.has(loc.id)) {
          seen.add(loc.id);
          ids.push(loc.id);
        }
      }
    }

    return ids;
  }, [
    isRouteFocusMode,
    highlightedLocationIds,
    settings.alwaysShowCustomPins,
    allLocations,
    pinEditSession?.locationId,
  ]);

  const updateSettings = useCallback(
    (patch: Partial<KioskSettings>) => {
      setSettings((prev) => {
        const next = {...prev, ...patch};
        try {
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
      if (patch.speechLang && history.length === 0) {
        setSubtitleText(WELCOME_SUBTITLE[patch.speechLang]);
      }
    },
    [history.length]
  );

  const handleSaveGoongApiKey = useCallback((nextKey: string) => {
    const saved = saveGoongApiKey(nextKey);
    setGoongApiKey(saved);
  }, []);

  const handleSyncFirebase = useCallback(async () => {
    setFirebaseSyncStatus((prev) => ({
      ...prev,
      phase: 'syncing',
      errorCode: undefined,
      message: isEnglish ? 'Syncing from Firebase Firestore...' : 'Đang đồng bộ từ Firebase Firestore...',
    }));

    const result = await syncFromFirestoreRest(DEFAULT_FIRESTORE_CONFIG_URL);
    if (result.ok && result.cache) {
      const synced = result.cache;
      setFirebaseCache(synced);

      // Apply any remote configuration fields provided in the Firestore document
      const patch = synced.configPatch;
      if (patch.goongApiKey) {
        const savedKey = saveGoongApiKey(patch.goongApiKey);
        setGoongApiKey(savedKey);
      }
      const settingsPatch: Partial<KioskSettings> = {};
      if (patch.vehicle) settingsPatch.vehicle = patch.vehicle;
      if (patch.voice) settingsPatch.voice = patch.voice;
      if (patch.basemap) settingsPatch.basemap = patch.basemap;
      if (typeof patch.strictTopicLock === 'boolean') {
        settingsPatch.strictTopicLock = patch.strictTopicLock;
      }
      if (Object.keys(settingsPatch).length > 0) {
        updateSettings(settingsPatch);
      }
      if (patch.kioskOrigin) {
        userLocation.updateKioskOrigin(patch.kioskOrigin);
      }
      if (patch.coordOverrides && Object.keys(patch.coordOverrides).length > 0) {
        setCoordOverrides((prev) => {
          const merged = {...prev, ...patch.coordOverrides};
          saveCoordOverrides(merged);
          return merged;
        });
      }

      const count = synced.locations.length;
      setFirebaseSyncStatus({
        phase: 'synced',
        locationCount: count,
        syncedAt: synced.syncedAt,
        collectionSynced: synced.collectionSynced,
        message: isEnglish
          ? `Synced ${count} location${count === 1 ? '' : 's'} from Firebase.`
          : `Đã đồng bộ ${count} địa điểm từ Firebase.`,
      });
    } else {
      const existingCache = loadFirebaseSyncCache();
      const cachedCount = existingCache?.locations.length ?? 0;
      const errText = isEnglish
        ? result.errorMessageEn || 'Failed to sync from Firebase.'
        : result.errorMessageVi || 'Không thể đồng bộ từ Firebase.';
      setFirebaseSyncStatus({
        phase: cachedCount > 0 ? 'cached' : 'error',
        locationCount: cachedCount,
        syncedAt: existingCache?.syncedAt ?? null,
        collectionSynced: Boolean(existingCache?.collectionSynced),
        errorCode: result.errorCode,
        message:
          cachedCount > 0
            ? isEnglish
              ? `${errText} Running smoothly with ${cachedCount} cached locations.`
              : `${errText} Đang chạy mượt với ${cachedCount} địa điểm đã lưu gần nhất.`
            : errText,
      });
    }
  }, [isEnglish, updateSettings, userLocation]);

  // Automatically fetch latest Firestore data on app startup (safe offline fallback to localStorage cache)
  useEffect(() => {
    if (hasAutoSyncedFirebaseRef.current) return;
    hasAutoSyncedFirebaseRef.current = true;
    void handleSyncFirebase();
  }, [handleSyncFirebase]);

  const handleSaveAiKnowledge = useCallback((text: string) => {
    const cleaned = text.trim().slice(0, AI_KNOWLEDGE_MAX_CHARS);
    setAiKnowledge(cleaned);
    try {
      localStorage.setItem(AI_KNOWLEDGE_STORAGE_KEY, cleaned);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleAddCustomLocation = useCallback((loc: DongVanLocation) => {
    setCustomLocations((prev) => {
      const next = [...prev, loc];
      saveCustomLocations(next);
      return next;
    });
  }, []);

  const handleDeleteCustomLocation = useCallback((id: string) => {
    setCustomLocations((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveCustomLocations(next);
      return next;
    });
    setFocusedLandmarkId((curr) => (curr === id ? null : curr));
  }, []);

  const handleUpdateLocationCoords = useCallback(
    (id: string, lat: number, lng: number) => {
      const isCustom = customLocations.some((c) => c.id === id);
      if (isCustom) {
        setCustomLocations((prev) => {
          const next = prev.map((c) => (c.id === id ? {...c, lat, lng} : c));
          saveCustomLocations(next);
          return next;
        });
      } else {
        setCoordOverrides((prev) => {
          const next = {...prev, [id]: {lat, lng}};
          saveCoordOverrides(next);
          return next;
        });
      }
    },
    [customLocations]
  );

  const handleBatchUpdateLocationCoords = useCallback(
    (updates: Record<string, {lat: number; lng: number}>) => {
      const entries = Object.entries(updates);
      if (entries.length === 0) return;

      const customIdSet = new Set(customLocations.map((c) => c.id));
      let hasCustomUpdates = false;
      const overridePatch: CoordOverrideMap = {};

      for (const [id, coord] of entries) {
        const clean = {
          lat: Number(Number(coord.lat).toFixed(6)),
          lng: Number(Number(coord.lng).toFixed(6)),
        };
        if (!Number.isFinite(clean.lat) || !Number.isFinite(clean.lng)) continue;
        if (customIdSet.has(id)) {
          hasCustomUpdates = true;
        } else {
          overridePatch[id] = clean;
        }
      }

      if (hasCustomUpdates) {
        setCustomLocations((prev) => {
          const next = prev.map((c) => {
            const u = updates[c.id];
            return u
              ? {
                  ...c,
                  lat: Number(Number(u.lat).toFixed(6)),
                  lng: Number(Number(u.lng).toFixed(6)),
                }
              : c;
          });
          saveCustomLocations(next);
          return next;
        });
      }

      if (Object.keys(overridePatch).length > 0) {
        setCoordOverrides((prev) => {
          const next = {...prev, ...overridePatch};
          saveCoordOverrides(next);
          return next;
        });
      }
    },
    [customLocations]
  );

  const handleResetLocationCoords = useCallback((id: string) => {
    setCoordOverrides((prev) => {
      const next = {...prev};
      delete next[id];
      saveCoordOverrides(next);
      return next;
    });
  }, []);

  // Interactive satellite pin calibration handlers (triggered from Settings)
  const handleStartPickLocationOnMap = useCallback((loc: DongVanLocation) => {
    setRouteData(null);
    setPendingPinIds([]);
    setFocusedLandmarkId(null);
    setPinEditSession({
      mode: 'location',
      locationId: loc.id,
      label: loc.name,
      lat: loc.lat,
      lng: loc.lng,
    });
  }, []);

  const handleStartPickKioskOriginOnMap = useCallback(() => {
    setRouteData(null);
    setPendingPinIds([]);
    setFocusedLandmarkId(null);
    const seed = userLocation.kioskOrigin
      ? {lat: userLocation.kioskOrigin.lat, lng: userLocation.kioskOrigin.lng}
      : userLocation.activePosition
        ? {lat: userLocation.activePosition.lat, lng: userLocation.activePosition.lng}
        : {lat: 23.2768, lng: 105.3627};
    setPinEditSession({
      mode: 'kiosk-origin',
      label: isEnglish ? 'Fixed Kiosk Origin' : 'Vị trí đứng Kiosk',
      lat: seed.lat,
      lng: seed.lng,
    });
  }, [userLocation.kioskOrigin, userLocation.activePosition, isEnglish]);

  const handleStartAddLocationOnMap = useCallback(() => {
    setRouteData(null);
    setPendingPinIds([]);
    setFocusedLandmarkId(null);
    const seed = userLocation.activePosition
      ? {lat: userLocation.activePosition.lat, lng: userLocation.activePosition.lng}
      : {lat: 23.2768, lng: 105.3627};
    setPinEditSession({
      mode: 'add-new',
      label: isEnglish ? 'New Place' : 'Điểm mới',
      lat: seed.lat,
      lng: seed.lng,
      hasPickedPoint: false,
    });
  }, [userLocation.activePosition, isEnglish]);

  const handleSwitchPinEditTarget = useCallback(
    (
      target:
        | {mode: 'location'; location: DongVanLocation}
        | {mode: 'kiosk-origin'}
        | {mode: 'add-new'}
    ) => {
      if (target.mode === 'add-new') {
        handleStartAddLocationOnMap();
      } else if (target.mode === 'kiosk-origin') {
        handleStartPickKioskOriginOnMap();
      } else {
        handleStartPickLocationOnMap(target.location);
      }
    },
    [handleStartAddLocationOnMap, handleStartPickKioskOriginOnMap, handleStartPickLocationOnMap]
  );

  const handleUpdatePinEditCoords = useCallback((lat: number, lng: number) => {
    setPinEditSession((prev) => (prev ? {...prev, lat, lng, hasPickedPoint: true} : null));
  }, []);

  const handleClearPickedNewPoint = useCallback(() => {
    setPinEditSession((prev) =>
      prev && prev.mode === 'add-new' ? {...prev, hasPickedPoint: false} : prev
    );
  }, []);

  const handleCreateLocationFromMap = useCallback(
    (loc: DongVanLocation) => {
      handleAddCustomLocation(loc);
      setPinEditSession(null);
    },
    [handleAddCustomLocation]
  );

  const handleSavePinEdit = useCallback(() => {
    if (!pinEditSession) return;
    if (pinEditSession.mode === 'kiosk-origin') {
      userLocation.updateKioskOrigin({
        enabled: true,
        lat: pinEditSession.lat,
        lng: pinEditSession.lng,
      });
    } else if (pinEditSession.locationId) {
      handleUpdateLocationCoords(pinEditSession.locationId, pinEditSession.lat, pinEditSession.lng);
    }
    setPinEditSession(null);
  }, [pinEditSession, userLocation, handleUpdateLocationCoords]);

  const handleCancelPinEdit = useCallback(() => {
    setPinEditSession(null);
  }, []);

  const resolveEffectiveMapAction = useCallback(
    (action: MapAction, queryText: string): {effectiveAction: MapAction; stopIds: string[]} => {
      const hasLiveOrigin = Boolean(userLocation.activePosition);
      const defaultOriginId = hasLiveOrigin ? USER_ORIGIN_ID : FALLBACK_ORIGIN_ID;

      let effectiveAction: MapAction = {...action};
      const matched = findMatchingLocationsInQuery(queryText, allLocations);

      // Client-side guarantee: mentioning any Firebase/custom location directly ALWAYS routes to it
      if (matched.length > 0 && effectiveAction.action !== 'draw_route') {
        if (matched.length === 1) {
          effectiveAction = {
            ...effectiveAction,
            action: 'draw_route',
            from_id: defaultOriginId,
            to_id: matched[0].id,
            waypoints: [],
          };
        } else if (matched.length >= 2) {
          effectiveAction = {
            ...effectiveAction,
            action: 'draw_route',
            from_id: matched[0].id,
            to_id: matched[matched.length - 1].id,
            waypoints: matched.slice(1, -1).map((m) => m.id),
          };
        }
      }

      // Upgrade any single-destination intro/recommendation (fly_to) to draw_route automatically
      if (
        effectiveAction.action === 'fly_to' &&
        effectiveAction.to_id &&
        effectiveAction.to_id !== defaultOriginId
      ) {
        effectiveAction = {
          ...effectiveAction,
          action: 'draw_route',
          from_id: defaultOriginId,
          waypoints: [],
        };
      }

      // Always route from live GPS / Kiosk standing position (or fallback town center) whenever from_id is absent or invalid
      if (effectiveAction.action === 'draw_route' && effectiveAction.to_id) {
        if (
          !effectiveAction.from_id ||
          !locationsById[effectiveAction.from_id] ||
          isVirtualOriginId(effectiveAction.from_id)
        ) {
          effectiveAction.from_id = defaultOriginId;
        }
      }

      const stopIds =
        effectiveAction.action === 'draw_route' &&
        effectiveAction.from_id &&
        effectiveAction.to_id &&
        effectiveAction.from_id !== effectiveAction.to_id &&
        locationsById[effectiveAction.from_id] &&
        locationsById[effectiveAction.to_id]
          ? [
              effectiveAction.from_id,
              ...(effectiveAction.waypoints || []).filter(
                (id) =>
                  id !== effectiveAction.from_id &&
                  id !== effectiveAction.to_id &&
                  Boolean(locationsById[id])
              ),
              effectiveAction.to_id,
            ]
          : [];

      return {effectiveAction, stopIds};
    },
    [allLocations, locationsById, userLocation.activePosition]
  );

  const runAssistantQuery = useCallback(
    async (
      queryText: string,
      speakFn: (
        text: string,
        lang: AppLanguage,
        opts?: {onAudioStart?: () => void}
      ) => Promise<void>,
      stopSpeakFn: () => void
    ) => {
      const cleaned = queryText.trim();
      if (!cleaned) return;

      // 0. INSTANT INTERRUPTION: cancel previous AI request, pending voice-sync timer, old TTS & old route
      const requestId = ++activeQueryIdRef.current;
      if (voiceSyncFallbackTimerRef.current !== null) {
        window.clearTimeout(voiceSyncFallbackTimerRef.current);
        voiceSyncFallbackTimerRef.current = null;
      }
      if (activeAssistantAbortRef.current) {
        activeAssistantAbortRef.current.abort();
        activeAssistantAbortRef.current = null;
      }
      stopSpeakFn();
      setIsQrOpen(false);
      setRouteData(null);
      setPendingPinIds([]);
      setFocusedLandmarkId(null);
      setErrorMsg(null);
      setIsThinking(true);

      // 1. BACKGROUND OSRM PREFETCH ONLY (in-memory, DO NOT draw onto map until voice audio.onplay!)
      const hasLiveOrigin = Boolean(userLocation.activePosition);
      const instantOriginId = hasLiveOrigin ? USER_ORIGIN_ID : FALLBACK_ORIGIN_ID;

      const localMatches = findMatchingLocationsInQuery(cleaned, allLocations);
      let prefetchedRouteKey: string | null = null;
      let prefetchedRoutePromise: Promise<RouteData | null> | null = null;

      if (localMatches.length === 1) {
        const stopIds = [instantOriginId, localMatches[0].id];
        if (stopIds[0] !== stopIds[1]) {
          prefetchedRouteKey = stopIds.join('->');
          prefetchedRoutePromise = fetchDongVanRoute(stopIds, locationsById).catch(() => null);
        }
      } else if (localMatches.length >= 2) {
        const stopIds = localMatches.map((m) => m.id);
        if (stopIds[0] !== stopIds[stopIds.length - 1]) {
          prefetchedRouteKey = stopIds.join('->');
          prefetchedRoutePromise = fetchDongVanRoute(stopIds, locationsById).catch(() => null);
        }
      }

      // 2. CALL GEMINI /api/assistant IN PARALLEL WITH OSRM PREFETCH
      const controller = new AbortController();
      activeAssistantAbortRef.current = controller;
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 15000);
      const firebaseLocationsForAi = resolvedDefaultLocations.filter((l) => l.isFromFirebase);
      const mergedKnowledgeForAi = [firebaseCache?.configPatch.aiKnowledge, aiKnowledge]
        .filter((s): s is string => Boolean(s && s.trim()))
        .join('\n\n')
        .slice(0, AI_KNOWLEDGE_MAX_CHARS);

      try {
        const res = await fetch('/api/assistant', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          signal: controller.signal,
          body: JSON.stringify({
            message: cleaned,
            history: history.slice(-4),
            preferredVehicle: settings.vehicle,
            customLocations: [...firebaseLocationsForAi, ...customLocations],
            coordOverrides,
            hasUserPosition: hasLiveOrigin,
            userOrigin: userLocation.activePosition
              ? {
                  lat: userLocation.activePosition.lat,
                  lng: userLocation.activePosition.lng,
                }
              : null,
            aiKnowledge: mergedKnowledgeForAi,
            strictTopicLock: settings.strictTopicLock,
          }),
        });

        if (activeQueryIdRef.current !== requestId) return;

        const data = (await res.json()) as AssistantResponse & {error?: string; code?: string};
        if (activeQueryIdRef.current !== requestId) return;
        if (!res.ok) {
          throw new Error(data.error || 'Không thể kết nối trợ lý AI lúc này.');
        }

        const replyLang: AppLanguage = data.language === 'en-US' ? 'en-US' : 'vi-VN';
        setSubtitleText(data.reply_text);
        setHistory((prev) => [
          ...prev.slice(-4),
          {role: 'user', text: cleaned},
          {role: 'assistant', text: data.reply_text},
        ]);

        if (data.map_action.vehicle) {
          updateSettings({vehicle: data.map_action.vehicle});
        }

        // 3. PREPARE OSRM ROUTE IN PARALLEL WITH GEMINI TTS (still NOT rendered onto map yet!)
        const {effectiveAction, stopIds} = resolveEffectiveMapAction(data.map_action, cleaned);
        let preparedRoutePromise: Promise<RouteData | null> | null = null;
        if (effectiveAction.action === 'draw_route' && stopIds.length >= 2) {
          const nextRouteKey = stopIds.join('->');
          preparedRoutePromise =
            prefetchedRouteKey === nextRouteKey && prefetchedRoutePromise
              ? prefetchedRoutePromise
              : fetchDongVanRoute(stopIds, locationsById).catch(() => null);
        }

        let visualsCommitted = false;
        const commitMapVisuals = async () => {
          if (visualsCommitted || activeQueryIdRef.current !== requestId) return;
          visualsCommitted = true;
          if (voiceSyncFallbackTimerRef.current !== null) {
            window.clearTimeout(voiceSyncFallbackTimerRef.current);
            voiceSyncFallbackTimerRef.current = null;
          }

          if (effectiveAction.action === 'draw_route' && preparedRoutePromise) {
            const fetchedRoute = await preparedRoutePromise;
            if (activeQueryIdRef.current !== requestId) return;
            if (fetchedRoute) {
              setPinEditSession(null);
              setIsQrOpen(false);
              setPendingPinIds([]);
              setFocusedLandmarkId(null);
              setRouteData(fetchedRoute);
              setRouteTriggerKey((k) => k + 1);
            }
          } else if (
            effectiveAction.action === 'fly_to' &&
            effectiveAction.to_id &&
            locationsById[effectiveAction.to_id]
          ) {
            setIsQrOpen(false);
            setRouteData(null);
            setPendingPinIds([]);
            setFocusedLandmarkId(effectiveAction.to_id);
            setFlyTriggerKey((k) => k + 1);
          } else {
            setIsQrOpen(false);
            setRouteData(null);
            setPendingPinIds([]);
            setFocusedLandmarkId(null);
            setOverviewTriggerKey((k) => k + 1);
          }
        };

        const shouldSpeak = Boolean(settings.autoSpeak || liveModeRef.current);
        if (shouldSpeak) {
          // 4-second safety fallback so route still renders if TTS fails or stalls
          voiceSyncFallbackTimerRef.current = window.setTimeout(() => {
            voiceSyncFallbackTimerRef.current = null;
            void commitMapVisuals();
          }, 4000);

          // VOICE-FIRST: play Gemini TTS first; commit OSRM route + car + fitBounds + QR right on audio.onplay
          void speakFn(data.reply_text, replyLang, {
            onAudioStart: () => {
              void commitMapVisuals();
            },
          });
        } else {
          await commitMapVisuals();
        }
      } catch (err) {
        if (activeQueryIdRef.current !== requestId) return;
        const isAbort = (err as Error)?.name === 'AbortError';
        if (isAbort && !timedOut) return;
        // If AI failed but user clearly named a local/Firebase place, still display the prefetched route
        if (prefetchedRoutePromise) {
          const fallbackRoute = await prefetchedRoutePromise;
          if (activeQueryIdRef.current === requestId && fallbackRoute) {
            setPinEditSession(null);
            setPendingPinIds([]);
            setFocusedLandmarkId(null);
            setRouteData(fallbackRoute);
            setRouteTriggerKey((k) => k + 1);
          }
        }
        if (activeQueryIdRef.current !== requestId) return;
        setErrorMsg(
          isAbort
            ? 'Kết nối Gemini AI quá thời gian chờ (15 giây). Vui lòng thử lại.'
            : (err as Error).message || 'Đã có lỗi xảy ra khi gọi Gemini AI. Vui lòng thử lại.'
        );
      } finally {
        window.clearTimeout(timeoutId);
        if (activeAssistantAbortRef.current === controller) {
          activeAssistantAbortRef.current = null;
        }
        if (activeQueryIdRef.current === requestId) {
          setIsThinking(false);
        }
      }
    },
    [
      allLocations,
      locationsById,
      history,
      settings.vehicle,
      settings.autoSpeak,
      settings.strictTopicLock,
      aiKnowledge,
      firebaseCache,
      resolvedDefaultLocations,
      customLocations,
      coordOverrides,
      userLocation.activePosition,
      updateSettings,
      resolveEffectiveMapAction,
    ]
  );

  const [pendingVoiceQuery, setPendingVoiceQuery] = useState<string | null>(null);

  const speech = useSpeechEngine({
    speechLang: settings.speechLang,
    voice: settings.voice,
    ultraFastVoice: settings.ultraFastVoice,
    liveMode,
    isBusy: isThinking,
    onFinalTranscript: (transcript) => {
      setPendingVoiceQuery(transcript);
    },
    onDisableLiveMode: () => {
      setLiveMode(false);
    },
  });

  const handleSubmitQuery = useCallback(
    (text: string) => {
      speech.clearSttError();
      speech.clearTtsError();
      void runAssistantQuery(text, speech.speak, speech.stopSpeaking);
    },
    [speech, runAssistantQuery]
  );

  useEffect(() => {
    if (!pendingVoiceQuery) return;
    const q = pendingVoiceQuery;
    setPendingVoiceQuery(null);
    handleSubmitQuery(q);
  }, [pendingVoiceQuery, handleSubmitQuery]);

  const handleToggleLiveMode = () => {
    if (liveMode) {
      setLiveMode(false);
      speech.stopListening();
    } else {
      setLiveMode(true);
      speech.startListening();
    }
  };

  const handleToggleMic = () => {
    if (speech.isListening) {
      if (liveMode) setLiveMode(false);
      speech.stopListening();
    } else {
      speech.startListening();
    }
  };

  const handleInterruptVoiceAndListen = () => {
    speech.stopSpeaking();
    if (liveMode) {
      speech.startListening();
    }
  };

  const stopSpeakingRef = useRef(speech.stopSpeaking);
  stopSpeakingRef.current = speech.stopSpeaking;

  const handleClearRoute = useCallback(() => {
    activeQueryIdRef.current += 1;
    if (voiceSyncFallbackTimerRef.current !== null) {
      window.clearTimeout(voiceSyncFallbackTimerRef.current);
      voiceSyncFallbackTimerRef.current = null;
    }
    if (activeAssistantAbortRef.current) {
      activeAssistantAbortRef.current.abort();
      activeAssistantAbortRef.current = null;
    }
    stopSpeakingRef.current();
    setIsThinking(false);
    setRouteData(null);
    setPendingPinIds([]);
    setFocusedLandmarkId(null);
    setIsQrOpen(false);
    setSubtitleText(WELCOME_SUBTITLE[settings.speechLang]);
    setOverviewTriggerKey((k) => k + 1);
  }, [settings.speechLang]);

  // Kiosk 60-second (1-minute) idle auto-reset:
  // - Restarts fresh from 60s on every destination switch or user interaction
  // - Only begins counting down AFTER AI finishes speaking the new destination's narration
  // - On timeout: clears route, hides QR, restores all glowing pins, and flies smoothly back to Kiosk/GPS standing point
  useEffect(() => {
    const hasActiveSession = Boolean(routeData) || Boolean(focusedLandmarkId);
    if (
      !hasActiveSession ||
      isThinking ||
      speech.isSpeaking ||
      speech.isTtsLoading ||
      isSettingsOpen ||
      Boolean(pinEditSession)
    ) {
      return;
    }

    let timeoutId: number | null = null;
    const armResetTimer = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      timeoutId = window.setTimeout(() => {
        handleClearRoute();
      }, KIOSK_IDLE_RESET_MS);
    };

    armResetTimer();

    const resetEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    resetEvents.forEach((evt) => window.addEventListener(evt, armResetTimer, {passive: true}));

    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      resetEvents.forEach((evt) => window.removeEventListener(evt, armResetTimer));
    };
  }, [
    routeData,
    routeTriggerKey,
    focusedLandmarkId,
    isThinking,
    speech.isSpeaking,
    speech.isTtsLoading,
    speech.interimTranscript,
    isSettingsOpen,
    pinEditSession,
    handleClearRoute,
  ]);

  const handleRequestRouteToLandmark = (landmark: DongVanLocation) => {
    const query = isEnglish
      ? `Route to ${landmark.nameEn || landmark.name}.`
      : `Chỉ đường đến ${landmark.name}.`;
    handleSubmitQuery(query);
  };

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#0c0f14]">
      {/* 100% Full-Screen Clean Goong Maps Canvas */}
      <DongVanMap
        allLocations={allLocations}
        locationsById={locationsById}
        activeLocationIds={activeLocationIds}
        highlightedLocationIds={highlightedLocationIds}
        onSelectLocationForRoute={handleRequestRouteToLandmark}
        basemap={settings.basemap}
        goongApiKey={goongApiKey}
        onChangeBasemap={(basemap) => updateSettings({basemap})}
        onFallbackStatusChange={setIsUsingFallbackBasemap}
        routeData={routeData}
        routeTriggerKey={routeTriggerKey}
        vehicleMode={settings.vehicle}
        focusedLandmarkId={focusedLandmarkId}
        flyTriggerKey={flyTriggerKey}
        overviewTriggerKey={overviewTriggerKey}
        isEnglish={isEnglish}
        userPosition={userLocation.activePosition}
        gpsStatus={userLocation.gpsStatus}
        onLocateMe={userLocation.requestLocateNow}
        pinEditSession={pinEditSession}
        onSwitchPinEditTarget={handleSwitchPinEditTarget}
        onUpdatePinEditCoords={handleUpdatePinEditCoords}
        onClearPickedNewPoint={handleClearPickedNewPoint}
        onCreateLocationFromMap={handleCreateLocationFromMap}
        onSavePinEdit={handleSavePinEdit}
        onCancelPinEdit={handleCancelPinEdit}
        onOpenSettings={() => {
          setSettingsTab('general');
          setIsSettingsOpen(true);
        }}
      />

      {/* Kiosk Auto-Visible QR Code Card (Appears immediately whenever a route is active — zero clicks needed) */}
      {!pinEditSession && (
        <KioskQrCard
          routeData={routeData}
          locationsById={locationsById}
          isEnglish={isEnglish}
          onExpandQr={() => setIsQrOpen(true)}
        />
      )}

      {/* Ultra-Minimal Floating Bottom Live Mode Bar (+ Compact Route Distance/Duration Strip) */}
      {!pinEditSession && (
        <AssistantPanel
          language={settings.speechLang}
          liveMode={liveMode}
          awaitingFirstGesture={speech.awaitingFirstGesture}
          onToggleLiveMode={handleToggleLiveMode}
          subtitleText={subtitleText}
          isThinking={isThinking}
          errorMsg={errorMsg}
          onClearError={() => {
            setErrorMsg(null);
            speech.clearSttError();
            speech.clearTtsError();
          }}
          isListening={speech.isListening}
          interimTranscript={speech.interimTranscript}
          sttError={speech.sttError}
          ttsError={speech.ttsError}
          isSpeaking={speech.isSpeaking}
          isTtsLoading={speech.isTtsLoading}
          routeData={routeData}
          vehicleMode={settings.vehicle}
          locationsById={locationsById}
          onToggleMic={handleToggleMic}
          onSubmitQuery={handleSubmitQuery}
          onStopVoice={handleInterruptVoiceAndListen}
          onClearRoute={handleClearRoute}
        />
      )}

      {/* Google Maps QR Transfer Modal */}
      <QrDirectionsModal
        isOpen={isQrOpen}
        onClose={() => setIsQrOpen(false)}
        routeData={routeData}
        focusedLandmarkId={focusedLandmarkId}
        locationsById={locationsById}
        isEnglish={isEnglish}
      />

      {/* Settings & Hidden Location Database Manager Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        initialTab={settingsTab}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={updateSettings}
        ttsError={speech.ttsError}
        isTestingAiVoice={speech.isTtsLoading || speech.isSpeaking}
        onTestAiVoice={() => {
          speech.clearTtsError();
          void speech.speak(
            isEnglish
              ? 'Hello! Welcome to Dong Van Karst Plateau. Gemini AI voice is ready to guide you.'
              : 'Xin chào quý khách đến với Cao nguyên đá Đồng Văn. Giọng đọc AI Gemini đã sẵn sàng phục vụ quý khách.',
            settings.speechLang
          );
        }}
        aiKnowledge={aiKnowledge}
        onSaveAiKnowledge={handleSaveAiKnowledge}
        goongApiKey={goongApiKey}
        onSaveGoongApiKey={handleSaveGoongApiKey}
        isUsingFallbackBasemap={isUsingFallbackBasemap}
        firebaseSyncStatus={firebaseSyncStatus}
        onSyncFirebase={handleSyncFirebase}
        defaultLocations={resolvedDefaultLocations}
        customLocations={customLocations}
        coordOverrides={coordOverrides}
        userPosition={userLocation.activePosition}
        gpsStatus={userLocation.gpsStatus}
        kioskOrigin={userLocation.kioskOrigin}
        onUpdateKioskOrigin={userLocation.updateKioskOrigin}
        onToggleKioskOriginEnabled={userLocation.toggleKioskOriginEnabled}
        onStartPickKioskOriginOnMap={handleStartPickKioskOriginOnMap}
        onStartPickLocationOnMap={handleStartPickLocationOnMap}
        onStartAddLocationOnMap={handleStartAddLocationOnMap}
        onAddCustomLocation={handleAddCustomLocation}
        onDeleteCustomLocation={handleDeleteCustomLocation}
        onUpdateLocationCoords={handleUpdateLocationCoords}
        onBatchUpdateLocationCoords={handleBatchUpdateLocationCoords}
        onResetLocationCoords={handleResetLocationCoords}
        onRouteToLocation={handleRequestRouteToLandmark}
      />

      <OfflineIndicator isEnglish={isEnglish} />
    </main>
  );
}
