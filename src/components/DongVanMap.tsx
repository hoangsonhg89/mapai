import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import * as maplibregl from 'maplibre-gl';
import {Check, Crosshair, Layers, LocateFixed, MapPin, Plus, Settings, Star, X} from 'lucide-react';
import {
  DONG_VAN_OVERVIEW,
  isVirtualOriginId,
  parseLatLngString,
  slugifyLocationName,
} from '../data/locations';
import type {
  BasemapStyle,
  DongVanLocation,
  GpsStatus,
  LocationCategoryGroup,
  MapPinEditSession,
  RouteData,
  UserPosition,
  VehicleMode,
} from '../types';
import {
  buildCumulativeDistances,
  sliceRouteAtProgress,
} from '../utils/routeUtils';
import {createFallbackMapStyle, resolveGoongOrFallbackStyle} from '../utils/goongMapStyle';

// Point MapLibre GL v6 to the self-contained ESM worker served from /maplibre-gl-worker.mjs
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

interface DongVanMapProps {
  allLocations: DongVanLocation[];
  locationsById: Record<string, DongVanLocation>;
  activeLocationIds: string[];
  highlightedLocationIds: string[];
  onSelectLocationForRoute?: (location: DongVanLocation) => void;
  basemap: BasemapStyle;
  goongApiKey: string;
  onChangeBasemap: (style: BasemapStyle) => void;
  onFallbackStatusChange?: (usingFallback: boolean) => void;
  routeData: RouteData | null;
  routeTriggerKey: number;
  vehicleMode: VehicleMode;
  focusedLandmarkId: string | null;
  flyTriggerKey: number;
  overviewTriggerKey: number;
  isEnglish: boolean;
  userPosition: UserPosition | null;
  gpsStatus: GpsStatus;
  onLocateMe: () => Promise<UserPosition | null>;
  pinEditSession: MapPinEditSession | null;
  onSwitchPinEditTarget: (
    target:
      | {mode: 'location'; location: DongVanLocation}
      | {mode: 'kiosk-origin'}
      | {mode: 'add-new'}
  ) => void;
  onUpdatePinEditCoords: (lat: number, lng: number) => void;
  onClearPickedNewPoint: () => void;
  onCreateLocationFromMap: (loc: DongVanLocation) => void;
  onSavePinEdit: () => void;
  onCancelPinEdit: () => void;
  onOpenSettings: () => void;
}

type NewPlaceCategoryKey = 'tourism' | 'food' | 'cafe' | 'stay';

const NEW_PLACE_CATEGORIES: Array<{
  key: NewPlaceCategoryKey;
  vi: string;
  en: string;
  category: string;
  categoryEn: string;
  categoryGroup: LocationCategoryGroup;
}> = [
  {
    key: 'tourism',
    vi: 'Du lịch',
    en: 'Tourism',
    category: 'Điểm du lịch',
    categoryEn: 'Tourism',
    categoryGroup: 'tourism',
  },
  {
    key: 'food',
    vi: 'Ẩm thực',
    en: 'Dining',
    category: 'Ẩm thực / Nhà hàng',
    categoryEn: 'Dining',
    categoryGroup: 'food_cafe',
  },
  {
    key: 'cafe',
    vi: 'Cà phê',
    en: 'Cafe',
    category: 'Cà phê & Đồ uống',
    categoryEn: 'Cafe & Drinks',
    categoryGroup: 'food_cafe',
  },
  {
    key: 'stay',
    vi: 'Lưu trú',
    en: 'Stay',
    category: 'Lưu trú / Homestay',
    categoryEn: 'Stay / Homestay',
    categoryGroup: 'stay',
  },
];

const ROUTE_ANIMATION_DURATION_MS = 18000;

function getCarModelSvg(): string {
  return `
    <svg viewBox="0 0 48 64" class="h-11 w-8 drop-shadow-[0_6px_12px_rgba(0,0,0,0.7)]" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M13 14 L5 0 L21 0 L19 14 Z" fill="url(#beamL)" opacity="0.72"/>
      <path d="M29 14 L27 0 L43 0 L35 14 Z" fill="url(#beamR)" opacity="0.72"/>
      <defs>
        <linearGradient id="beamL" x1="15" y1="14" x2="13" y2="0" gradientUnits="userSpaceOnUse">
          <stop stop-color="#fef08a" stop-opacity="0.95"/>
          <stop offset="1" stop-color="#fbbf24" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="beamR" x1="33" y1="14" x2="35" y2="0" gradientUnits="userSpaceOnUse">
          <stop stop-color="#fef08a" stop-opacity="0.95"/>
          <stop offset="1" stop-color="#fbbf24" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="carBody" x1="24" y1="12" x2="24" y2="58" gradientUnits="userSpaceOnUse">
          <stop stop-color="#fde68a"/>
          <stop offset="0.45" stop-color="#f59e0b"/>
          <stop offset="1" stop-color="#b45309"/>
        </linearGradient>
      </defs>
      <rect x="9" y="19" width="4" height="10" rx="2" fill="#0c0f14"/>
      <rect x="35" y="19" width="4" height="10" rx="2" fill="#0c0f14"/>
      <rect x="9" y="42" width="4" height="10" rx="2" fill="#0c0f14"/>
      <rect x="35" y="42" width="4" height="10" rx="2" fill="#0c0f14"/>
      <rect x="12" y="12" width="24" height="46" rx="8" fill="url(#carBody)" stroke="#fffbeb" stroke-width="1.6"/>
      <path d="M16 16 Q24 14 32 16 L31 24 L17 24 Z" fill="#fef3c7" opacity="0.45"/>
      <path d="M15.5 25 Q24 22.5 32.5 25 L31 33 L17 33 Z" fill="#0f172a" stroke="#fde68a" stroke-opacity="0.4" stroke-width="0.8"/>
      <rect x="16.5" y="33.5" width="15" height="13" rx="3" fill="#d97706" stroke="#fef3c7" stroke-opacity="0.55" stroke-width="0.9"/>
      <path d="M17 47.5 L31 47.5 L32 52.5 Q24 54 16 52.5 Z" fill="#0f172a"/>
      <rect x="14.5" y="12.5" width="5" height="2.4" rx="1" fill="#fef9c3"/>
      <rect x="28.5" y="12.5" width="5" height="2.4" rx="1" fill="#fef9c3"/>
      <rect x="14.5" y="55.5" width="5.5" height="2" rx="1" fill="#ef4444"/>
      <rect x="28" y="55.5" width="5.5" height="2" rx="1" fill="#ef4444"/>
    </svg>
  `;
}

function getMotorbikeModelSvg(): string {
  return `
    <svg viewBox="0 0 36 56" class="h-10 w-6 drop-shadow-[0_5px_10px_rgba(0,0,0,0.7)]" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M13 12 L8 0 L28 0 L23 12 Z" fill="#fef08a" opacity="0.48"/>
      <rect x="15.5" y="8" width="5" height="12" rx="2.5" fill="#0c0f14"/>
      <rect x="15.5" y="38" width="5" height="12" rx="2.5" fill="#0c0f14"/>
      <rect x="7" y="17" width="22" height="3.2" rx="1.6" fill="#e2e8f0"/>
      <rect x="13" y="14" width="10" height="30" rx="5" fill="#f59e0b" stroke="#fffbeb" stroke-width="1.4"/>
      <circle cx="18" cy="27" r="5.2" fill="#0f172a" stroke="#fde68a" stroke-width="1.4"/>
      <circle cx="18" cy="11.5" r="2.2" fill="#fef9c3"/>
      <rect x="15.5" y="43.5" width="5" height="2" rx="1" fill="#ef4444"/>
    </svg>
  `;
}

const STAR_PIN_SVG = `
  <svg viewBox="0 0 24 24" class="h-3 w-3 text-white drop-shadow-[0_1px_1px_rgba(124,45,18,0.8)]" fill="currentColor" aria-hidden="true">
    <path d="M12 2.4l2.86 5.8 6.4.93-4.63 4.51 1.09 6.37L12 17l-5.72 3.01 1.09-6.37-4.63-4.51 6.4-.93L12 2.4z"/>
  </svg>
`;

const LANDMARK_PIN_SVG = `
  <svg viewBox="0 0 24 24" class="h-3 w-3 text-white drop-shadow-[0_1px_1px_rgba(8,51,68,0.8)]" fill="currentColor" aria-hidden="true">
    <path d="M12 3.2L19.6 12 12 20.8 4.4 12 12 3.2zm0 5.3L8.8 12 12 15.5 15.2 12 12 8.5z"/>
  </svg>
`;

const ROUTE_ARROW_SVG = `
  <svg viewBox="0 0 20 20" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 10h12M11 5l5 5-5 5"/>
  </svg>
`;

const PIN_LABEL_ZOOM_THRESHOLD = 16.2;

type PinStyleVariant = 'glow-gold' | 'glow-cyan' | 'static';

function getPinStyleVariant(loc: DongVanLocation): PinStyleVariant {
  if (!loc.isFromFirebase && !loc.isFeatured && !loc.isCustom) {
    return 'static';
  }
  const isBusinessOrPriority =
    Boolean(loc.isFeatured) ||
    loc.categoryGroup === 'stay' ||
    loc.categoryGroup === 'food_cafe';
  return isBusinessOrPriority ? 'glow-gold' : 'glow-cyan';
}

function getStaggeredDelaySec(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  const bucket = Math.abs(hash) % 4;
  return `${(-bucket * 0.6).toFixed(1)}s`;
}

function lerpAngleDeg(current: number, target: number, factor: number): number {
  const diff = ((((target - current) % 360) + 540) % 360) - 180;
  return (current + diff * factor + 360) % 360;
}

function createEmptyInitialStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [],
  };
}

interface LineFeature {
  type: 'Feature';
  properties: Record<string, never>;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

function emptyLineFeature(): LineFeature {
  return {
    type: 'Feature',
    properties: {},
    geometry: {type: 'LineString', coordinates: []},
  };
}

export const DongVanMap: React.FC<DongVanMapProps> = ({
  allLocations,
  locationsById,
  activeLocationIds,
  highlightedLocationIds,
  onSelectLocationForRoute,
  basemap,
  goongApiKey,
  onChangeBasemap,
  onFallbackStatusChange,
  routeData,
  routeTriggerKey,
  vehicleMode,
  focusedLandmarkId,
  flyTriggerKey,
  overviewTriggerKey,
  isEnglish,
  userPosition,
  gpsStatus,
  onLocateMe,
  pinEditSession,
  onSwitchPinEditTarget,
  onUpdatePinEditCoords,
  onClearPickedNewPoint,
  onCreateLocationFromMap,
  onSavePinEdit,
  onCancelPinEdit,
  onOpenSettings,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const mapReadyRef = useRef(false);
  const basemapRef = useRef<BasemapStyle>(basemap);
  basemapRef.current = basemap;
  const usingFallbackRef = useRef(false);
  const appliedStyleSignatureRef = useRef<string | null>(null);
  const onFallbackStatusChangeRef = useRef(onFallbackStatusChange);
  onFallbackStatusChangeRef.current = onFallbackStatusChange;
  const onSelectLocationForRouteRef = useRef(onSelectLocationForRoute);
  onSelectLocationForRouteRef.current = onSelectLocationForRoute;
  const locationsByIdRef = useRef(locationsById);
  locationsByIdRef.current = locationsById;

  const activeMarkersRef = useRef<
    Map<string, {marker: maplibregl.Marker; el: HTMLDivElement; styleKey: PinStyleVariant}>
  >(new Map());
  const tappedPinIdRef = useRef<string | null>(null);
  const vehicleMarkerRef = useRef<maplibregl.Marker | null>(null);
  const vehicleElRef = useRef<HTMLDivElement | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const editMarkerRef = useRef<maplibregl.Marker | null>(null);

  const rafRef = useRef<number | null>(null);
  const animProgressRef = useRef<number>(0);
  const lastFrameTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const smoothBearingRef = useRef<number | null>(null);

  const [locateNotice, setLocateNotice] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [hudPasteInput, setHudPasteInput] = useState('');

  // Compact Add-New-Location popup state (for Map Picker click-to-add)
  const [newLocName, setNewLocName] = useState('');
  const [newLocAliases, setNewLocAliases] = useState('');
  const [newLocCategory, setNewLocCategory] = useState<NewPlaceCategoryKey>('food');
  const [newLocFeatured, setNewLocFeatured] = useState(false);
  const [newLocDesc, setNewLocDesc] = useState('');
  const [newLocError, setNewLocError] = useState<string | null>(null);
  const newLocNameInputRef = useRef<HTMLInputElement | null>(null);

  const hasAutoCenteredUserRef = useRef(false);
  const initialUserPosRef = useRef(userPosition);
  const userPositionRef = useRef<UserPosition | null>(userPosition);
  userPositionRef.current = userPosition;

  const pinEditActiveRef = useRef<boolean>(false);
  pinEditActiveRef.current = Boolean(pinEditSession);
  const onUpdatePinEditCoordsRef = useRef(onUpdatePinEditCoords);
  onUpdatePinEditCoordsRef.current = onUpdatePinEditCoords;
  const prevEditSessionKeyRef = useRef<string | null>(null);
  const prevEditMarkerModeRef = useRef<string | null>(null);
  const prevFlyTriggerKeyRef = useRef<number>(0);
  const prevOverviewTriggerKeyRef = useRef<number>(0);

  const routeMetrics = useMemo(() => {
    if (!routeData || routeData.coordinates.length < 2) return null;
    const {cumDist, totalDist} = buildCumulativeDistances(routeData.coordinates);
    return {cumDist, totalDist};
  }, [routeData]);

  const routeDataRef = useRef<RouteData | null>(routeData);
  routeDataRef.current = routeData;
  const routeMetricsRef = useRef(routeMetrics);
  routeMetricsRef.current = routeMetrics;
  const hasActiveOrPendingRouteRef = useRef<boolean>(false);
  hasActiveOrPendingRouteRef.current = Boolean(routeData) || highlightedLocationIds.length > 0;

  const ensureRouteLayers = useCallback((map: maplibregl.Map) => {
    if (!map.getSource('route-preview-src')) {
      map.addSource('route-preview-src', {
        type: 'geojson',
        data: emptyLineFeature(),
      });
    }
    if (!map.getLayer('route-preview-line')) {
      map.addLayer({
        id: 'route-preview-line',
        type: 'line',
        source: 'route-preview-src',
        layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {
          'line-color': '#d97706',
          'line-width': 3.5,
          'line-opacity': 0.55,
          'line-dasharray': [2, 2.2],
        },
      });
    }

    if (!map.getSource('route-active-src')) {
      map.addSource('route-active-src', {
        type: 'geojson',
        data: emptyLineFeature(),
      });
    }
    if (!map.getLayer('route-active-halo')) {
      map.addLayer({
        id: 'route-active-halo',
        type: 'line',
        source: 'route-active-src',
        layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {
          'line-color': '#f59e0b',
          'line-width': 16,
          'line-opacity': 0.24,
          'line-blur': 8,
        },
      });
    }
    if (!map.getLayer('route-active-casing')) {
      map.addLayer({
        id: 'route-active-casing',
        type: 'line',
        source: 'route-active-src',
        layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {
          'line-color': '#1e293b',
          'line-width': 8.5,
          'line-opacity': 0.72,
        },
      });
    }
    if (!map.getLayer('route-active-body')) {
      map.addLayer({
        id: 'route-active-body',
        type: 'line',
        source: 'route-active-src',
        layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {
          'line-color': '#f59e0b',
          'line-width': 5.5,
          'line-opacity': 0.98,
        },
      });
    }
    if (!map.getLayer('route-active-core')) {
      map.addLayer({
        id: 'route-active-core',
        type: 'line',
        source: 'route-active-src',
        layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {
          'line-color': '#fef3c7',
          'line-width': 2.0,
          'line-opacity': 0.95,
        },
      });
    }
  }, []);

  const updateRouteGeoJson = useCallback(
    (fullCoords: [number, number][], activeCoords: [number, number][]) => {
      const map = mapRef.current;
      if (!map || !mapReadyRef.current) return;

      const previewSrc = map.getSource('route-preview-src') as maplibregl.GeoJSONSource | undefined;
      const activeSrc = map.getSource('route-active-src') as maplibregl.GeoJSONSource | undefined;

      if (previewSrc) {
        previewSrc.setData(
          fullCoords.length >= 2
            ? {
                type: 'Feature',
                properties: {},
                geometry: {type: 'LineString', coordinates: fullCoords},
              }
            : emptyLineFeature()
        );
      }
      if (activeSrc) {
        activeSrc.setData(
          activeCoords.length >= 2
            ? {
                type: 'Feature',
                properties: {},
                geometry: {type: 'LineString', coordinates: activeCoords},
              }
            : emptyLineFeature()
        );
      }
    },
    []
  );

  const stopAnimationLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    isPlayingRef.current = false;
  }, []);

  // Initialize MapLibre GL JS once — 100% clean canvas centered on user GPS / Dong Van
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const seedPos = initialUserPosRef.current;
    const initialCenter: [number, number] = seedPos
      ? [seedPos.lng, seedPos.lat]
      : [105.3627, 23.2768];
    const initialZoom = seedPos ? 15.8 : 14.5;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: createEmptyInitialStyle(),
        center: initialCenter,
        zoom: initialZoom,
        pitch: 0,
        bearing: 0,
        maxPitch: 60,
        minZoom: 8.5,
        maxZoom: 18.5,
        attributionControl: false,
      });
    } catch (err) {
      console.error('[DongVanMap] Failed to initialize MapLibre:', err);
      setMapInitError(
        (err as Error)?.message || 'Trình duyệt hiện chưa hỗ trợ WebGL để hiển thị bản đồ.'
      );
      return;
    }

    if (seedPos) {
      hasAutoCenteredUserRef.current = true;
    }

    const rehydrateOverlaysOnStyleLoad = () => {
      ensureRouteLayers(map);
      const activeRoute = routeDataRef.current;
      const metrics = routeMetricsRef.current;
      if (activeRoute && activeRoute.coordinates.length >= 2) {
        const activeCoords =
          metrics && animProgressRef.current > 0
            ? sliceRouteAtProgress(
                activeRoute.coordinates,
                metrics.cumDist,
                metrics.totalDist,
                animProgressRef.current
              ).sliced
            : [activeRoute.coordinates[0], activeRoute.coordinates[0]];
        updateRouteGeoJson(activeRoute.coordinates, activeCoords);
      } else {
        updateRouteGeoJson([], []);
      }
    };

    const syncZoomNearClass = () => {
      const el = containerRef.current;
      if (!el) return;
      const isNear = map.getZoom() >= PIN_LABEL_ZOOM_THRESHOLD;
      el.classList.toggle('dv-zoom-near', isNear);
    };

    const dismissTappedPin = () => {
      const prevId = tappedPinIdRef.current;
      if (!prevId) return;
      const prevEntry = activeMarkersRef.current.get(prevId);
      if (prevEntry) {
        prevEntry.el.classList.remove('dv-pin-tapped');
      }
      tappedPinIdRef.current = null;
    };

    map.on('load', () => {
      mapReadyRef.current = true;
      setMapReady(true);
      syncZoomNearClass();
      ensureRouteLayers(map);

      const vehicleEl = document.createElement('div');
      vehicleEl.className = 'pointer-events-none hidden items-center justify-center z-20';
      vehicleEl.innerHTML = `
        <div class="relative flex items-center justify-center">
          <div class="absolute h-9 w-9 rounded-full bg-amber-400/25 blur-md"></div>
          <div data-vehicle-rotator style="will-change: transform;" class="relative flex items-center justify-center">
            ${getCarModelSvg()}
          </div>
        </div>
      `;
      vehicleElRef.current = vehicleEl;
      vehicleMarkerRef.current = new maplibregl.Marker({
        element: vehicleEl,
        anchor: 'center',
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat(DONG_VAN_OVERVIEW.center)
        .addTo(map);
    });

    map.on('zoom', syncZoomNearClass);
    map.on('click', dismissTappedPin);
    map.on('style.load', rehydrateOverlaysOnStyleLoad);

    // Safe fallback guard if Goong Tiles Key hits 401/403/429 during tile loading
    map.on('error', (evt) => {
      if (usingFallbackRef.current) return;
      const errObj = evt?.error as {status?: number; message?: string} | undefined;
      const status = Number(errObj?.status || 0);
      const msg = String(errObj?.message || '');
      const isGoongAuthOrQuotaError =
        status === 401 ||
        status === 403 ||
        status === 429 ||
        msg.includes('API_KEY_INVALID') ||
        (msg.includes('tiles.goong.io') && (status >= 400 || msg.includes('Failed to fetch')));
      if (isGoongAuthOrQuotaError) {
        usingFallbackRef.current = true;
        onFallbackStatusChangeRef.current?.(true);
        map.setStyle(createFallbackMapStyle(basemapRef.current), {diff: false});
      }
    });

    mapRef.current = map;

    return () => {
      stopAnimationLoop();
      mapReadyRef.current = false;
      appliedStyleSignatureRef.current = null;
      setMapReady(false);
      map.remove();
      mapRef.current = null;
      activeMarkersRef.current.clear();
      vehicleMarkerRef.current = null;
      userMarkerRef.current = null;
      editMarkerRef.current = null;
    };
  }, [stopAnimationLoop, ensureRouteLayers, updateRouteGeoJson]);

  // Sync live GPS / Fixed Kiosk pulsing blue dot & auto-fly straight into it on startup
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!userPosition) {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      return;
    }

    const labelText =
      userPosition.source === 'kiosk'
        ? isEnglish
          ? 'Kiosk'
          : 'Vị trí Kiosk'
        : isEnglish
          ? 'You'
          : 'Vị trí của bạn';

    const userLng = Number(userPosition.lng);
    const userLat = Number(userPosition.lat);
    if (!Number.isFinite(userLng) || !Number.isFinite(userLat)) return;

    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'pointer-events-none z-20';
      el.innerHTML = `
        <div class="relative flex h-6 w-6 items-center justify-center">
          <div data-user-label class="absolute bottom-7 left-1/2 -translate-x-1/2 rounded-md border border-sky-400/50 bg-[#0b1726]/88 px-2 py-0.5 text-[10px] font-semibold text-sky-100 shadow backdrop-blur-sm whitespace-nowrap"></div>
          <span class="absolute h-8 w-8 rounded-full bg-sky-400/40 animate-ping"></span>
          <span class="absolute h-5 w-5 rounded-full bg-sky-400/25"></span>
          <span class="relative h-3.5 w-3.5 rounded-full border-[2.5px] border-white bg-sky-500 shadow-[0_0_12px_rgba(14,165,233,0.95)]"></span>
        </div>
      `;
      const labelEl = el.querySelector('[data-user-label]');
      if (labelEl) labelEl.textContent = labelText;
      userMarkerRef.current = new maplibregl.Marker({element: el, anchor: 'center'})
        .setLngLat([userLng, userLat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userLng, userLat]);
      const labelEl = userMarkerRef.current.getElement().querySelector('[data-user-label]');
      if (labelEl) labelEl.textContent = labelText;
    }

    // Auto-fly straight to the pulsing blue GPS dot once on app launch (blocked whenever a route is active/pending)
    if (
      !hasAutoCenteredUserRef.current &&
      !routeDataRef.current &&
      !hasActiveOrPendingRouteRef.current &&
      !pinEditActiveRef.current
    ) {
      hasAutoCenteredUserRef.current = true;
      map.flyTo({
        center: [userLng, userLat],
        zoom: 15.8,
        pitch: 0,
        bearing: 0,
        duration: 850,
        essential: true,
      });
    }
  }, [userPosition, isEnglish, mapReady]);

  // Dynamically render Live Mode active pins + all Firebase / Featured / Custom glowing pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const cleanIds = activeLocationIds.filter(
      (id) => !isVirtualOriginId(id) && Boolean(locationsById[id])
    );
    const nextIdSet = new Set(cleanIds);
    const highlightedSet = new Set(highlightedLocationIds);

    const routeNonOriginStops = routeData
      ? routeData.stopIds.filter((sid) => !isVirtualOriginId(sid))
      : [];

    // Immediately remove any old pins no longer active
    activeMarkersRef.current.forEach(({marker}, id) => {
      if (!nextIdSet.has(id)) {
        marker.remove();
        activeMarkersRef.current.delete(id);
        if (tappedPinIdRef.current === id) {
          tappedPinIdRef.current = null;
        }
      }
    });

    // Drop or update pins — strict 2-layer DOM (bare outer MapLibre wrapper + inner animated pin) with anchor: 'center'
    cleanIds.forEach((id) => {
      const loc = locationsById[id];
      if (!loc) return;
      const lng = Number(loc.lng);
      const lat = Number(loc.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

      const styleKey = getPinStyleVariant(loc);
      const isHighlighted = highlightedSet.has(id);
      const displayName =
        isEnglish && loc.nameEn ? loc.nameEn.split(' (')[0] : loc.shortName || loc.name;
      const stopIdx = routeNonOriginStops.indexOf(id);
      const labelText =
        routeNonOriginStops.length > 1 && stopIdx >= 0
          ? `${stopIdx + 1}. ${displayName}`
          : displayName;

      const existing = activeMarkersRef.current.get(id);
      if (existing && existing.styleKey === styleKey) {
        existing.marker.setLngLat([lng, lat]);
        existing.el.classList.toggle('dv-pin-active', isHighlighted);
        const labelEl = existing.el.querySelector('[data-pin-label]');
        if (labelEl) labelEl.textContent = labelText;
        const routeBtn = existing.el.querySelector<HTMLButtonElement>('[data-route-btn]');
        if (routeBtn) {
          routeBtn.title = isEnglish ? 'Directions' : 'Chỉ đường';
          routeBtn.setAttribute(
            'aria-label',
            isEnglish ? `Directions to ${displayName}` : `Chỉ đường đến ${displayName}`
          );
        }
        return;
      }

      if (existing) {
        existing.marker.remove();
        activeMarkersRef.current.delete(id);
      }

      // Outer marker shell: NEVER apply position, transform, animation, or contain here!
      const el = document.createElement('div');
      const delaySec = getStaggeredDelaySec(id);
      const isGold = styleKey === 'glow-gold';
      const isCyan = styleKey === 'glow-cyan';

      if (isGold || isCyan) {
        const themeClass = isGold ? 'dv-pin-gold' : 'dv-pin-cyan';
        const labelBorderClass = isGold
          ? 'border-amber-400/85 bg-[#141012]/94 text-amber-100 shadow-[0_4px_14px_rgba(245,158,11,0.34)]'
          : 'border-cyan-400/85 bg-[#0b1620]/94 text-cyan-50 shadow-[0_4px_14px_rgba(6,182,212,0.34)]';
        const badgeGlyph = isGold
          ? '<span class="text-amber-400 leading-none" aria-hidden="true">★</span>'
          : '<span class="h-1.5 w-1.5 rounded-full bg-cyan-300 shrink-0" aria-hidden="true"></span>';
        const routeBtnClass = isGold
          ? 'bg-amber-400/20 text-amber-200 hover:bg-amber-400 hover:text-[#140d07]'
          : 'bg-cyan-400/20 text-cyan-200 hover:bg-cyan-400 hover:text-[#061820]';

        el.className = `dv-marker-shell ${themeClass} ${isHighlighted ? 'dv-pin-active' : ''} ${
          isGold ? 'z-30' : 'z-[25]'
        }`;
        el.innerHTML = `
          <div class="dv-pin-inner">
            <div class="dv-pin-label-wrap">
              <div class="flex items-center gap-1.5 rounded-lg border ${labelBorderClass} px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md">
                ${badgeGlyph}
                <span data-pin-label></span>
                <button type="button" data-route-btn class="dv-pin-route-btn ml-0.5 h-5 w-5 items-center justify-center rounded-md transition ${routeBtnClass}">
                  ${ROUTE_ARROW_SVG}
                </button>
              </div>
            </div>
            <span class="dv-glow-ripple" style="animation-delay: ${delaySec};"></span>
            <span class="dv-glow-core">
              ${isGold ? STAR_PIN_SVG : LANDMARK_PIN_SVG}
            </span>
          </div>
        `;
      } else {
        el.className = `dv-marker-shell ${isHighlighted ? 'dv-pin-active' : ''} z-20`;
        el.innerHTML = `
          <div class="dv-pin-inner">
            <div class="dv-pin-label-wrap">
              <div class="flex items-center gap-1 rounded-md border border-white/25 bg-[#0e121a]/90 px-2 py-0.5 text-[11px] font-medium text-[#f5efe6] shadow-md backdrop-blur-sm">
                <span class="h-1.5 w-1.5 rounded-full bg-amber-400/90"></span>
                <span data-pin-label></span>
              </div>
            </div>
            <span class="relative flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-amber-600 shadow-[0_2px_8px_rgba(0,0,0,0.55)]">
              <span class="h-1.5 w-1.5 rounded-full bg-white"></span>
            </span>
          </div>
        `;
      }

      const labelEl = el.querySelector('[data-pin-label]');
      if (labelEl) labelEl.textContent = labelText;
      const routeBtn = el.querySelector<HTMLButtonElement>('[data-route-btn]');
      if (routeBtn) {
        routeBtn.title = isEnglish ? 'Directions' : 'Chỉ đường';
        routeBtn.setAttribute(
          'aria-label',
          isEnglish ? `Directions to ${displayName}` : `Chỉ đường đến ${displayName}`
        );
      }

      el.addEventListener('click', (evt) => {
        if (pinEditActiveRef.current) return;
        const target = evt.target as HTMLElement | null;
        if (target?.closest('[data-route-btn]')) {
          evt.stopPropagation();
          const currentLoc = locationsByIdRef.current[id];
          if (currentLoc) {
            onSelectLocationForRouteRef.current?.(currentLoc);
          }
          el.classList.remove('dv-pin-tapped');
          if (tappedPinIdRef.current === id) {
            tappedPinIdRef.current = null;
          }
          return;
        }
        evt.stopPropagation();
        const prevId = tappedPinIdRef.current;
        if (prevId && prevId !== id) {
          activeMarkersRef.current.get(prevId)?.el.classList.remove('dv-pin-tapped');
        }
        const willTap = prevId !== id;
        el.classList.toggle('dv-pin-tapped', willTap);
        tappedPinIdRef.current = willTap ? id : null;
      });

      const marker = new maplibregl.Marker({element: el, anchor: 'center'})
        .setLngLat([lng, lat])
        .addTo(map);
      activeMarkersRef.current.set(id, {marker, el, styleKey});
    });
  }, [activeLocationIds, highlightedLocationIds, locationsById, routeData, isEnglish, mapReady]);

  // Auto-focus Name field whenever the user clicks on the map to add a new place
  useEffect(() => {
    if (pinEditSession?.mode === 'add-new' && pinEditSession.hasPickedPoint) {
      setNewLocError(null);
      window.setTimeout(() => {
        newLocNameInputRef.current?.focus();
      }, 40);
    } else if (!pinEditSession || pinEditSession.mode !== 'add-new') {
      setNewLocName('');
      setNewLocAliases('');
      setNewLocCategory('food');
      setNewLocFeatured(false);
      setNewLocDesc('');
      setNewLocError(null);
    }
  }, [pinEditSession?.mode, pinEditSession?.hasPickedPoint]);

  // Interactive Map Picker mode (calibrate existing pins OR click anywhere on Goong Maps to add new place)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!pinEditSession) {
      prevEditSessionKeyRef.current = null;
      prevEditMarkerModeRef.current = null;
      map.getCanvas().style.cursor = '';
      if (editMarkerRef.current) {
        editMarkerRef.current.remove();
        editMarkerRef.current = null;
      }
      return;
    }

    const sessionKey = `${pinEditSession.mode}:${pinEditSession.locationId || 'kiosk'}`;
    map.getCanvas().style.cursor = 'crosshair';
    setHudPasteInput(`${pinEditSession.lat.toFixed(6)}, ${pinEditSession.lng.toFixed(6)}`);

    // Fly to target rooftop when switching to calibrate an existing location or Kiosk origin
    if (prevEditSessionKeyRef.current !== sessionKey) {
      prevEditSessionKeyRef.current = sessionKey;
      if (pinEditSession.mode !== 'add-new') {
        if (basemap !== 'satellite') {
          onChangeBasemap('satellite');
        }
        map.flyTo({
          center: [pinEditSession.lng, pinEditSession.lat],
          zoom: 17.6,
          pitch: 0,
          bearing: 0,
          duration: 850,
          essential: true,
        });
      }
    }

    const shouldShowPin =
      pinEditSession.mode !== 'add-new' || Boolean(pinEditSession.hasPickedPoint);

    if (!shouldShowPin) {
      if (editMarkerRef.current) {
        editMarkerRef.current.remove();
        editMarkerRef.current = null;
        prevEditMarkerModeRef.current = null;
      }
    } else {
      const editingLoc = pinEditSession.locationId
        ? locationsById[pinEditSession.locationId]
        : undefined;
      const editVariant: PinStyleVariant =
        pinEditSession.mode === 'add-new'
          ? 'glow-gold'
          : editingLoc
            ? getPinStyleVariant(editingLoc)
            : 'static';
      const isGlowingEdit = editVariant !== 'static';
      const isCyanEdit = editVariant === 'glow-cyan';
      const markerStyleKey = `${pinEditSession.mode}:${editVariant}:${pinEditSession.label}`;

      if (!editMarkerRef.current || prevEditMarkerModeRef.current !== markerStyleKey) {
        if (editMarkerRef.current) {
          editMarkerRef.current.remove();
          editMarkerRef.current = null;
        }
        prevEditMarkerModeRef.current = markerStyleKey;

        const isNewPin = pinEditSession.mode === 'add-new';
        const pillText = isNewPin
          ? isEnglish
            ? 'New Place'
            : 'Điểm mới'
          : pinEditSession.label;
        const el = document.createElement('div');
        el.className = `cursor-grab active:cursor-grabbing z-40 ${
          isCyanEdit ? 'dv-pin-cyan' : 'dv-pin-gold'
        }`;
        el.innerHTML = isGlowingEdit
          ? `
            <div class="relative flex h-10 w-10 items-center justify-center">
              <div class="absolute bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full border-2 border-white ${
                isCyanEdit
                  ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-[#051822] shadow-[0_4px_16px_rgba(6,182,212,0.58)]'
                  : 'bg-gradient-to-r from-amber-400 to-orange-500 text-[#140d07] shadow-[0_4px_16px_rgba(245,158,11,0.65)]'
              } px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap pointer-events-none">
                ${isCyanEdit ? '' : '<span aria-hidden="true">★</span>'}
                <span data-edit-label></span>
              </div>
              <span class="dv-glow-ripple"></span>
              <span class="dv-glow-core" style="width: 26px; height: 26px;">
                ${isCyanEdit ? LANDMARK_PIN_SVG : STAR_PIN_SVG}
              </span>
            </div>
          `
          : `
            <div class="relative flex h-9 w-9 items-center justify-center">
              <div class="absolute bottom-10 left-1/2 -translate-x-1/2 rounded-full border-2 border-white bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold text-[#05120d] shadow-lg whitespace-nowrap pointer-events-none">
                <span data-edit-label></span>
              </div>
              <span class="absolute h-10 w-10 rounded-full border-2 border-emerald-300/80 bg-emerald-400/20 animate-ping"></span>
              <span class="relative flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-emerald-500 shadow-[0_0_18px_rgba(16,185,129,0.9)]">
                <span class="h-1.5 w-1.5 rounded-full bg-white"></span>
              </span>
            </div>
          `;

        const editLabelEl = el.querySelector('[data-edit-label]');
        if (editLabelEl) editLabelEl.textContent = pillText;

        const marker = new maplibregl.Marker({
          element: el,
          anchor: 'center',
          draggable: true,
        })
          .setLngLat([Number(pinEditSession.lng), Number(pinEditSession.lat)])
          .addTo(map);

        const syncFromMarker = () => {
          const lngLat = marker.getLngLat();
          onUpdatePinEditCoordsRef.current(
            Number(lngLat.lat.toFixed(6)),
            Number(lngLat.lng.toFixed(6))
          );
        };
        marker.on('drag', syncFromMarker);
        marker.on('dragend', syncFromMarker);
        editMarkerRef.current = marker;
      } else {
        editMarkerRef.current.setLngLat([Number(pinEditSession.lng), Number(pinEditSession.lat)]);
      }
    }

    const handleMapClick = (e: maplibregl.MapMouseEvent) => {
      if (!pinEditActiveRef.current) return;
      const lat = Number(e.lngLat.lat.toFixed(6));
      const lng = Number(e.lngLat.lng.toFixed(6));
      editMarkerRef.current?.setLngLat([lng, lat]);
      onUpdatePinEditCoordsRef.current(lat, lng);
    };

    map.on('click', handleMapClick);
    return () => {
      map.off('click', handleMapClick);
    };
  }, [pinEditSession, locationsById, mapReady, basemap, onChangeBasemap, isEnglish]);

  // Load & switch Goong Maps style (Street / Satellite) with safe fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const signature = `${basemap}::${goongApiKey.trim()}`;
    if (appliedStyleSignatureRef.current === signature) return;

    const controller = new AbortController();
    let cancelled = false;

    void resolveGoongOrFallbackStyle(basemap, goongApiKey, controller.signal)
      .then((result) => {
        if (cancelled || !mapRef.current) return;
        usingFallbackRef.current = result.usingFallback;
        onFallbackStatusChangeRef.current?.(result.usingFallback);
        appliedStyleSignatureRef.current = signature;
        mapRef.current.setStyle(result.style, {diff: false});
      })
      .catch(() => {
        // aborted by newer basemap/key switch
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [basemap, goongApiKey, mapReady]);

  // Update vehicle model SVG when vehicleMode switches
  useEffect(() => {
    if (!vehicleElRef.current) return;
    const rotator = vehicleElRef.current.querySelector('[data-vehicle-rotator]');
    if (!rotator) return;
    rotator.innerHTML = vehicleMode === 'car' ? getCarModelSvg() : getMotorbikeModelSvg();
  }, [vehicleMode, mapReady]);

  // Clear route geometry & vehicle immediately whenever routeData becomes null
  useEffect(() => {
    if (routeData) return;
    stopAnimationLoop();
    animProgressRef.current = 0;
    smoothBearingRef.current = null;
    updateRouteGeoJson([], []);
    if (vehicleElRef.current) {
      vehicleElRef.current.classList.add('hidden');
      vehicleElRef.current.classList.remove('flex');
    }
  }, [routeData, stopAnimationLoop, updateRouteGeoJson]);

  // Smooth OSRM vehicle animation loop
  const runAnimationFrom = useCallback(
    (startProgress: number) => {
      if (!routeData || !routeMetrics || !mapRef.current) return;

      stopAnimationLoop();
      animProgressRef.current = startProgress;
      isPlayingRef.current = true;
      lastFrameTimeRef.current = performance.now();
      if (startProgress === 0) {
        smoothBearingRef.current = null;
      }

      if (vehicleElRef.current) {
        vehicleElRef.current.classList.remove('hidden');
        vehicleElRef.current.classList.add('flex');
      }

      const tick = (now: number) => {
        if (!isPlayingRef.current || !routeData || !routeMetrics) return;
        const dt = Math.min(60, now - lastFrameTimeRef.current);
        lastFrameTimeRef.current = now;

        const nextProgress = Math.min(1, animProgressRef.current + dt / ROUTE_ANIMATION_DURATION_MS);
        animProgressRef.current = nextProgress;

        const {sliced, head, bearing} = sliceRouteAtProgress(
          routeData.coordinates,
          routeMetrics.cumDist,
          routeMetrics.totalDist,
          nextProgress
        );

        updateRouteGeoJson(routeData.coordinates, sliced);

        if (vehicleMarkerRef.current) {
          vehicleMarkerRef.current.setLngLat(head);
          const nextBearing =
            smoothBearingRef.current === null
              ? bearing
              : lerpAngleDeg(smoothBearingRef.current, bearing, 0.16);
          smoothBearingRef.current = nextBearing;
          vehicleMarkerRef.current.setRotation(nextBearing);
        }

        if (nextProgress < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          isPlayingRef.current = false;
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [routeData, routeMetrics, stopAnimationLoop, updateRouteGeoJson]
  );

  // Kiosk Auto-FitBounds: frame 100% of the entire OSRM route (all polyline points + start blue dot + destination pin)
  const fitRouteOverview = useCallback((route: RouteData) => {
    const map = mapRef.current;
    if (!map || route.coordinates.length < 2) return;

    const bounds = new maplibregl.LngLatBounds();
    let pointCount = 0;
    const extendSafe = (lng: number, lat: number) => {
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        bounds.extend([lng, lat]);
        pointCount += 1;
      }
    };

    // 1. Include 100% of every OSRM route vertex
    for (const [lng, lat] of route.coordinates) {
      extendSafe(Number(lng), Number(lat));
    }

    // 2. Include all stop coordinates (origin, waypoints, destination)
    if (route.stopCoords && route.stopCoords.length > 0) {
      for (const [lng, lat] of route.stopCoords) {
        extendSafe(Number(lng), Number(lat));
      }
    }

    // 3. Include resolved location coordinates from locationsById for exact pin framing
    for (const stopId of route.stopIds) {
      const loc = locationsByIdRef.current[stopId];
      if (loc) {
        extendSafe(Number(loc.lng), Number(loc.lat));
      }
    }

    // 4. Include live GPS / Kiosk standing blue dot when routing from current position
    const currentUserPos = userPositionRef.current;
    if (currentUserPos && (route.stopIds.length === 0 || isVirtualOriginId(route.stopIds[0]))) {
      extendSafe(Number(currentUserPos.lng), Number(currentUserPos.lat));
    }

    if (pointCount < 2) return;

    const vw = containerRef.current?.clientWidth || window.innerWidth;
    const vh = containerRef.current?.clientHeight || window.innerHeight;

    // Exact Kiosk padding: { top: 70, bottom: 130, left: 60, right: 240 }
    // Safely scale down only on very narrow viewports so MapLibre never overflows canvas dimensions
    const padding =
      vw >= 520 && vh >= 360
        ? {top: 70, bottom: 130, left: 60, right: 240}
        : {
            top: Math.min(70, Math.round(vh * 0.16)),
            bottom: Math.min(130, Math.round(vh * 0.28)),
            left: Math.min(40, Math.round(vw * 0.1)),
            right: Math.min(180, Math.round(vw * 0.34)),
          };

    // Cancel any conflicting in-flight camera animation before fitting the complete route
    map.stop();
    map.fitBounds(bounds, {
      padding,
      pitch: 0,
      bearing: 0,
      maxZoom: 16,
      duration: 1000,
      essential: true,
    });
  }, []);

  // Draw route & launch animated car whenever a new route arrives (camera stays 100% locked on full-route overview)
  useEffect(() => {
    if (!routeData || !routeMetrics || routeTriggerKey === 0 || !mapReady) return;
    const map = mapRef.current;
    if (!map) return;

    stopAnimationLoop();
    smoothBearingRef.current = null;
    animProgressRef.current = 0;

    updateRouteGeoJson(routeData.coordinates, [routeData.coordinates[0], routeData.coordinates[0]]);
    fitRouteOverview(routeData);

    const startTimer = window.setTimeout(() => {
      runAnimationFrom(0);
    }, 300);

    return () => {
      window.clearTimeout(startTimer);
    };
  }, [
    routeData,
    routeMetrics,
    routeTriggerKey,
    mapReady,
    stopAnimationLoop,
    updateRouteGeoJson,
    fitRouteOverview,
    runAnimationFrom,
  ]);

  // Fly to a single destination pin ONLY when explicitly triggered AND no route is active
  useEffect(() => {
    if (flyTriggerKey === 0 || flyTriggerKey === prevFlyTriggerKeyRef.current) return;
    prevFlyTriggerKeyRef.current = flyTriggerKey;

    // Strictly block single-pin flyTo while an OSRM route is active or in Pin Edit mode
    if (!focusedLandmarkId || routeDataRef.current || pinEditActiveRef.current) return;
    const lm = locationsByIdRef.current[focusedLandmarkId];
    const map = mapRef.current;
    if (!lm || !map) return;

    map.flyTo({
      center: [Number(lm.lng), Number(lm.lat)],
      zoom: 15.8,
      pitch: 0,
      bearing: 0,
      padding: {top: 72, bottom: 140, left: 48, right: 48},
      duration: 750,
      essential: true,
    });
  }, [focusedLandmarkId, flyTriggerKey]);

  // Recenter smoothly ONLY when session explicitly resets AND no route is active
  useEffect(() => {
    if (overviewTriggerKey === 0 || overviewTriggerKey === prevOverviewTriggerKeyRef.current) {
      return;
    }
    prevOverviewTriggerKeyRef.current = overviewTriggerKey;

    // Strictly block overview/GPS flyTo while an OSRM route is active or in Pin Edit mode
    if (routeDataRef.current || pinEditActiveRef.current) return;
    const map = mapRef.current;
    if (!map) return;

    const currentPos = userPositionRef.current;
    const targetCenter: [number, number] = currentPos
      ? [Number(currentPos.lng), Number(currentPos.lat)]
      : [105.3627, 23.2768];

    map.flyTo({
      center: targetCenter,
      zoom: currentPos ? 15.8 : 14.5,
      pitch: 0,
      bearing: 0,
      duration: 750,
      essential: true,
    });
  }, [overviewTriggerKey]);

  const handleLocateButtonClick = async () => {
    setLocateNotice(null);
    const pos = await onLocateMe();
    if (pos && mapRef.current) {
      // If a route is currently displayed, keep Kiosk full-route framing locked instead of flying away to GPS
      if (routeDataRef.current) {
        fitRouteOverview(routeDataRef.current);
        return;
      }
      mapRef.current.flyTo({
        center: [Number(pos.lng), Number(pos.lat)],
        zoom: 16.2,
        pitch: 0,
        bearing: 0,
        duration: 850,
        essential: true,
      });
    } else {
      setLocateNotice(
        isEnglish
          ? 'GPS unavailable. Set a fixed position in Settings.'
          : 'Chưa lấy được GPS. Hãy đặt vị trí cố định trong Cài đặt.'
      );
      window.setTimeout(() => setLocateNotice(null), 4000);
    }
  };

  const handleHudPasteChange = (value: string) => {
    setHudPasteInput(value);
    const parsed = parseLatLngString(value);
    if (parsed) {
      onUpdatePinEditCoords(parsed.lat, parsed.lng);
      mapRef.current?.easeTo({center: [parsed.lng, parsed.lat], duration: 350});
    }
  };

  const handleSaveNewLocationFromMap = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinEditSession || pinEditSession.mode !== 'add-new' || !pinEditSession.hasPickedPoint) {
      return;
    }
    const trimmedName = newLocName.trim();
    if (!trimmedName) {
      setNewLocError(isEnglish ? 'Please enter a location name.' : 'Vui lòng nhập tên địa điểm.');
      newLocNameInputRef.current?.focus();
      return;
    }

    const catMeta =
      NEW_PLACE_CATEGORIES.find((c) => c.key === newLocCategory) ?? NEW_PLACE_CATEGORIES[0];
    const baseId = slugifyLocationName(trimmedName);
    const uniqueId = locationsById[baseId] ? `${baseId}-${Date.now().toString(36).slice(-4)}` : baseId;
    const aliases = newLocAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const created: DongVanLocation = {
      id: uniqueId,
      name: trimmedName,
      shortName: trimmedName,
      aliases,
      lat: Number(pinEditSession.lat.toFixed(6)),
      lng: Number(pinEditSession.lng.toFixed(6)),
      description:
        newLocDesc.trim() ||
        (isEnglish
          ? `${catMeta.categoryEn} in Dong Van (${pinEditSession.lat.toFixed(4)}, ${pinEditSession.lng.toFixed(4)}).`
          : `${catMeta.category} tại Đồng Văn (${pinEditSession.lat.toFixed(4)}, ${pinEditSession.lng.toFixed(4)}).`),
      isFeatured: newLocFeatured,
      categoryGroup: catMeta.categoryGroup,
      category: catMeta.category,
      categoryEn: catMeta.categoryEn,
      defaultBearing: 0,
      defaultPitch: 0,
      defaultZoom: 15.8,
      isCustom: true,
    };

    onCreateLocationFromMap(created);
    setNewLocName('');
    setNewLocAliases('');
    setNewLocCategory('food');
    setNewLocFeatured(false);
    setNewLocDesc('');
    setNewLocError(null);
    setSavedToast(
      isEnglish
        ? `Saved "${created.name}"! Ask for it in Live Mode right away.`
        : `Đã lưu "${created.name}"! Hỏi ngay trong Live Mode để chỉ đường.`
    );
    window.setTimeout(() => setSavedToast(null), 4200);
  };

  const pickerDropdownValue =
    pinEditSession?.mode === 'kiosk-origin'
      ? '__kiosk__'
      : pinEditSession?.mode === 'location' && pinEditSession.locationId
        ? pinEditSession.locationId
        : '';

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c0f14]">
      <div ref={containerRef} className="h-full w-full" />

      {mapInitError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#0c0f14]/92 p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-amber-400/30 bg-[#141a26] p-5 shadow-2xl">
            <p className="text-sm font-semibold text-amber-300">
              {isEnglish ? 'Unable to initialize map' : 'Không thể khởi tạo bản đồ 3D'}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#cfc6b8]">{mapInitError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 inline-flex min-h-[38px] items-center justify-center rounded-xl bg-amber-500 px-4 text-xs font-semibold text-[#0c0f14] transition hover:bg-amber-400"
            >
              {isEnglish ? 'Reload' : 'Tải lại'}
            </button>
          </div>
        </div>
      )}

      {/* Minimal Top-Right Corner: ONLY 3 Tiny Circular Icon-Only Buttons (Layer, GPS, Settings) */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChangeBasemap(basemap === 'street' ? 'satellite' : 'street')}
          title={
            basemap === 'street'
              ? isEnglish
                ? 'Switch to Satellite'
                : 'Chuyển sang Vệ tinh'
              : isEnglish
                ? 'Switch to Street'
                : 'Chuyển sang Đường phố'
          }
          aria-label={
            basemap === 'street'
              ? isEnglish
                ? 'Switch to Satellite map'
                : 'Chuyển bản đồ Vệ tinh'
              : isEnglish
                ? 'Switch to Street map'
                : 'Chuyển bản đồ Đường phố'
          }
          className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition active:scale-95 focus-visible:outline-2 focus-visible:outline-amber-400 ${
            basemap === 'satellite'
              ? 'border-amber-400/70 bg-amber-500 text-[#0c0f14]'
              : 'border-white/20 bg-[#0e121a]/82 text-[#f5efe6] hover:bg-[#0e121a]'
          }`}
        >
          <Layers className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          onClick={() => void handleLocateButtonClick()}
          title={
            userPosition?.source === 'kiosk'
              ? isEnglish
                ? 'Center on Kiosk Position'
                : 'Về vị trí Kiosk'
              : isEnglish
                ? 'My GPS Location'
                : 'Định vị GPS'
          }
          aria-label={isEnglish ? 'Center on my GPS location' : 'Định vị GPS của tôi'}
          className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition active:scale-95 focus-visible:outline-2 focus-visible:outline-sky-400 ${
            userPosition
              ? 'border-sky-400/60 bg-sky-500/90 text-white hover:bg-sky-500'
              : 'border-white/20 bg-[#0e121a]/82 text-[#f5efe6] hover:border-sky-400/50 hover:text-sky-300'
          }`}
        >
          <LocateFixed className={`h-[18px] w-[18px] ${gpsStatus === 'locating' ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={isEnglish ? 'Settings' : 'Cài đặt'}
          aria-label={isEnglish ? 'Open settings' : 'Mở cài đặt'}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-[#0e121a]/82 text-[#f5efe6] shadow-lg backdrop-blur-md transition hover:bg-[#0e121a] hover:text-amber-300 active:scale-95 focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          <Settings className="h-[18px] w-[18px]" />
        </button>
      </div>

      {locateNotice && (
        <div
          role="status"
          className="absolute right-3 top-16 z-30 max-w-[260px] rounded-xl border border-sky-400/35 bg-[#0d1724]/92 px-3 py-1.5 text-[11px] text-sky-100 shadow-lg backdrop-blur-md"
        >
          {locateNotice}
        </div>
      )}

      {savedToast && (
        <div
          role="status"
          className="absolute left-3 top-3 z-30 flex max-w-[280px] items-center gap-2 rounded-xl border border-emerald-400/45 bg-[#0b1915]/94 px-3 py-2 text-xs font-medium text-emerald-100 shadow-xl backdrop-blur-md"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{savedToast}</span>
        </div>
      )}

      {/* Map Picker Floating Top Bar (ONLY visible in Map Picker Mode) */}
      {pinEditSession && (
        <div className="absolute left-3 right-36 top-3 z-30 max-w-xl rounded-2xl border border-white/15 bg-[#0e121a]/92 p-2 shadow-2xl backdrop-blur-xl sm:right-40">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Existing Places Selector */}
            <select
              value={pickerDropdownValue}
              aria-label={isEnglish ? 'Select existing location to adjust' : 'Chọn địa điểm cũ để chỉnh tọa độ'}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                if (val === '__kiosk__') {
                  onSwitchPinEditTarget({mode: 'kiosk-origin'});
                } else {
                  const found = allLocations.find((l) => l.id === val);
                  if (found) {
                    onSwitchPinEditTarget({mode: 'location', location: found});
                  }
                }
              }}
              className="h-9 min-w-[140px] flex-1 rounded-xl border border-white/15 bg-[#151b28] px-2.5 text-xs font-medium text-[#f5efe6] focus:border-amber-400/60 focus:outline-none"
            >
              {pinEditSession.mode === 'add-new' && (
                <option value="">
                  {isEnglish ? 'Adjust existing place...' : 'Chọn điểm cũ để chỉnh...'}
                </option>
              )}
              <option value="__kiosk__">
                {isEnglish ? 'Fixed Kiosk Origin' : 'Vị trí đứng Kiosk'}
              </option>
              {allLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.isFeatured ? '★ ' : ''}
                  {isEnglish && loc.nameEn ? loc.nameEn.split(' (')[0] : loc.name}
                </option>
              ))}
            </select>

            {/* + Add New Point Button */}
            <button
              type="button"
              onClick={() => onSwitchPinEditTarget({mode: 'add-new'})}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition active:scale-95 whitespace-nowrap ${
                pinEditSession.mode === 'add-new'
                  ? 'bg-amber-500 text-[#0c0f14] shadow-[0_0_16px_rgba(245,158,11,0.45)]'
                  : 'border border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>{isEnglish ? 'Add New Point' : 'Thêm điểm mới'}</span>
            </button>

            <button
              type="button"
              onClick={onCancelPinEdit}
              title={isEnglish ? 'Exit Map Picker' : 'Thoát chỉnh tọa độ'}
              aria-label={isEnglish ? 'Exit Map Picker' : 'Thoát chỉnh tọa độ'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/5 text-[#cfc6b8] transition hover:bg-white/12 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p
            className={`mt-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium ${
              pinEditSession.mode === 'add-new' ? 'text-amber-300' : 'text-emerald-300'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0" />
            <span>
              {pinEditSession.mode === 'add-new'
                ? isEnglish
                  ? 'Click anywhere on the map to create a new location'
                  : 'Bấm vào vị trí bất kỳ trên bản đồ để tạo địa điểm mới'
                : isEnglish
                  ? 'Drag the green pin or click on the map to update coordinates'
                  : 'Kéo thả ghim xanh hoặc bấm trực tiếp lên bản đồ để chỉnh tọa độ'}
            </span>
          </p>
        </div>
      )}

      {/* Compact Add-New-Location Popup Modal (Opens immediately after clicking Goong Maps in Add-New mode) */}
      {pinEditSession?.mode === 'add-new' && pinEditSession.hasPickedPoint && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isEnglish ? 'Add New Location' : 'Thêm địa điểm mới'}
          className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-sm rounded-2xl border border-amber-300/35 bg-[#101520]/96 p-4 shadow-2xl backdrop-blur-xl sm:bottom-5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#f8f3ea]">
                <MapPin className="h-4 w-4 text-amber-400" />
                <span>{isEnglish ? 'New Location on Map' : 'Tạo địa điểm mới'}</span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-amber-300/90 tabular-nums">
                {pinEditSession.lat.toFixed(6)}, {pinEditSession.lng.toFixed(6)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearPickedNewPoint}
              aria-label={isEnglish ? 'Cancel picked point' : 'Hủy điểm vừa chấm'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#b9b0a2] transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSaveNewLocationFromMap} className="mt-3 space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#cfc6b8]">
                {isEnglish ? 'Location Name *' : 'Tên địa điểm *'}
              </label>
              <input
                ref={newLocNameInputRef}
                type="text"
                value={newLocName}
                onChange={(e) => {
                  setNewLocName(e.target.value);
                  setNewLocError(null);
                }}
                placeholder={isEnglish ? 'e.g. Nui Da Cafe' : 'VD: Quán Cà phê Núi Đá'}
                className="mt-1 h-10 w-full rounded-xl border border-white/15 bg-[#161d2b] px-3 text-xs text-[#f5efe6] placeholder-[#827b6e] focus:border-amber-400/70 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#cfc6b8]">
                {isEnglish ? 'Aliases (comma-separated)' : 'Tên gọi khác / Aliases (cách nhau dấu phẩy)'}
              </label>
              <input
                type="text"
                value={newLocAliases}
                onChange={(e) => setNewLocAliases(e.target.value)}
                placeholder={isEnglish ? 'nui da, stone cafe' : 'cà phê núi đá, quán núi đá'}
                className="mt-1 h-9 w-full rounded-xl border border-white/12 bg-[#161d2b] px-3 text-xs text-[#f5efe6] placeholder-[#827b6e] focus:border-amber-400/70 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#cfc6b8]">
                {isEnglish ? 'Category' : 'Phân loại'}
              </label>
              <div className="mt-1 grid grid-cols-4 gap-1">
                {NEW_PLACE_CATEGORIES.map((cat) => {
                  const active = newLocCategory === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setNewLocCategory(cat.key)}
                      className={`h-8 rounded-lg px-1.5 text-[11px] font-semibold transition whitespace-nowrap ${
                        active
                          ? 'bg-amber-500 text-[#0c0f14]'
                          : 'border border-white/10 bg-[#161d2b] text-[#cfc6b8] hover:text-white'
                      }`}
                    >
                      {isEnglish ? cat.en : cat.vi}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex min-h-[36px] cursor-pointer items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-500/8 px-3 py-1.5 text-xs font-medium text-amber-100 select-none">
              <input
                type="checkbox"
                checked={newLocFeatured}
                onChange={(e) => setNewLocFeatured(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
              <Star
                className={`h-3.5 w-3.5 shrink-0 ${
                  newLocFeatured ? 'fill-amber-400 text-amber-400' : 'text-amber-300/70'
                }`}
              />
              <span>{isEnglish ? 'Mark as Featured ⭐' : 'Đánh dấu ưu tiên ⭐'}</span>
            </label>

            <div>
              <label className="block text-[11px] font-medium text-[#cfc6b8]">
                {isEnglish ? 'Short Description (optional)' : 'Mô tả ngắn (không bắt buộc)'}
              </label>
              <textarea
                rows={2}
                value={newLocDesc}
                onChange={(e) => setNewLocDesc(e.target.value)}
                placeholder={
                  isEnglish
                    ? 'Mountain view coffee shop near Old Quarter...'
                    : 'Quán đẹp view núi ngay trung tâm thị trấn...'
                }
                className="mt-1 w-full resize-none rounded-xl border border-white/12 bg-[#161d2b] px-3 py-2 text-xs text-[#f5efe6] placeholder-[#827b6e] focus:border-amber-400/70 focus:outline-none"
              />
            </div>

            {newLocError && (
              <p role="alert" className="text-[11px] font-medium text-red-300">
                {newLocError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClearPickedNewPoint}
                className="min-h-[40px] rounded-xl border border-white/15 px-3.5 text-xs font-medium text-[#d8d0c3] transition hover:bg-white/10"
              >
                {isEnglish ? 'Cancel' : 'Hủy'}
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-[#0c0f14] transition hover:bg-amber-400 whitespace-nowrap"
              >
                <Check className="h-4 w-4" />
                <span>{isEnglish ? 'Save Location' : 'Lưu địa điểm'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bottom Calibration HUD (ONLY when calibrating an existing place or Kiosk origin) */}
      {pinEditSession && pinEditSession.mode !== 'add-new' && (
        <div className="absolute bottom-3 left-3 right-3 z-30 mx-auto max-w-xl rounded-2xl border-2 border-emerald-400/65 bg-[#0c1614]/95 p-4 shadow-2xl backdrop-blur-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <Crosshair className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {pinEditSession.mode === 'kiosk-origin'
                    ? isEnglish
                      ? 'Pinning Fixed Kiosk Position'
                      : 'Đang đặt vị trí đứng cố định (Kiosk)'
                    : isEnglish
                      ? `Calibrating Pin: ${pinEditSession.label}`
                      : `Đang chỉnh vị trí ghim: ${pinEditSession.label}`}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#d6e2dc]">
                {isEnglish
                  ? 'Drag the green pin or click directly on the exact rooftop.'
                  : 'Kéo thả ghim xanh hoặc bấm trực tiếp vào đúng vị trí trên bản đồ.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancelPinEdit}
              aria-label={isEnglish ? 'Cancel calibration' : 'Hủy chỉnh ghim'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#a9bdb4] transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              value={hudPasteInput}
              onChange={(e) => handleHudPasteChange(e.target.value)}
              aria-label={isEnglish ? 'Coordinates lat, lng' : 'Tọa độ lat, lng'}
              placeholder="23.276800, 105.362700"
              className="min-h-[40px] flex-1 rounded-xl border border-emerald-400/35 bg-[#09100f] px-3 font-mono text-xs text-emerald-100 placeholder-[#6d867c] tabular-nums focus:border-emerald-300 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancelPinEdit}
                className="min-h-[40px] rounded-xl border border-white/15 px-3.5 text-xs font-medium text-[#d6e2dc] transition hover:bg-white/10"
              >
                {isEnglish ? 'Cancel' : 'Hủy'}
              </button>
              <button
                type="button"
                onClick={onSavePinEdit}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-[#05120d] transition hover:bg-emerald-400 whitespace-nowrap"
              >
                <Check className="h-4 w-4" />
                <span>{isEnglish ? 'Save Pin' : 'Lưu vị trí'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
