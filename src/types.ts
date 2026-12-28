export type MapActionType = 'fly_to' | 'draw_route' | 'overview';
export type VehicleMode = 'motorbike' | 'car';
export type BasemapStyle = 'street' | 'satellite';
export type AppLanguage = 'vi-VN' | 'en-US';
export type GeminiVoiceName = 'Aoede' | 'Kore' | 'Zephyr' | 'Fenrir' | 'Puck';

export type LocationCategoryGroup = 'tourism' | 'stay' | 'food_cafe';

/**
 * Standard location model stored in src/data/locations.ts and localStorage.
 */
export interface DongVanLocation {
  id: string;
  name: string;
  aliases: string[];
  lat: number;
  lng: number;
  description: string;
  isFeatured?: boolean;
  categoryGroup?: LocationCategoryGroup;
  // Extended optional metadata for rich map cards & bilingual guidance
  nameEn?: string;
  shortName?: string;
  category?: string;
  categoryEn?: string;
  elevationM?: number;
  image?: string;
  descriptionEn?: string;
  bestTimeVi?: string;
  bestTimeEn?: string;
  travelFromTownVi?: string;
  travelFromTownEn?: string;
  roadNotesVi?: string;
  roadNotesEn?: string;
  highlightsVi?: string[];
  highlightsEn?: string[];
  stopSuggestionsVi?: string[];
  stopSuggestionsEn?: string[];
  defaultBearing?: number;
  defaultPitch?: number;
  defaultZoom?: number;
  isCustom?: boolean;
  isFromFirebase?: boolean;
}

export interface FirebaseConfigPatch {
  goongApiKey?: string;
  aiKnowledge?: string;
  vehicle?: VehicleMode;
  voice?: GeminiVoiceName;
  basemap?: BasemapStyle;
  strictTopicLock?: boolean;
  kioskOrigin?: KioskOriginConfig;
  coordOverrides?: Record<string, {lat: number; lng: number}>;
}

export interface FirebaseSyncCache {
  sourceUrl: string;
  syncedAt: string;
  locations: DongVanLocation[];
  configPatch: FirebaseConfigPatch;
  collectionSynced: boolean;
}

export type FirebaseSyncPhase = 'idle' | 'syncing' | 'synced' | 'cached' | 'error';

export interface FirebaseSyncStatus {
  phase: FirebaseSyncPhase;
  locationCount: number;
  syncedAt: string | null;
  collectionSynced: boolean;
  message: string;
  errorCode?: 'PERMISSION_DENIED' | 'NOT_FOUND' | 'NETWORK' | 'PARSE' | 'HTTP_ERROR';
}

export interface MapAction {
  action: MapActionType;
  from_id: string;
  to_id: string;
  waypoints: string[];
  vehicle: VehicleMode;
}

export interface AssistantResponse {
  reply_text: string;
  language: AppLanguage;
  highlight_tip: string;
  map_action: MapAction;
}

export interface RouteData {
  stopIds: string[];
  stopCoords: [number, number][];
  coordinates: [number, number][];
  distanceKm: number;
  durationMinCar: number;
  durationMinMotorbike: number;
  source: 'osrm' | 'fallback-curve';
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface KioskSettings {
  voice: GeminiVoiceName;
  vehicle: VehicleMode;
  basemap: BasemapStyle;
  autoSpeak: boolean;
  ultraFastVoice: boolean;
  strictTopicLock: boolean;
  alwaysShowCustomPins: boolean;
  speechLang: AppLanguage;
}

export type GpsStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unsupported';

export interface UserPosition {
  lat: number;
  lng: number;
  source: 'gps' | 'kiosk';
  accuracyM?: number;
}

export interface KioskOriginConfig {
  enabled: boolean;
  lat: number;
  lng: number;
  label?: string;
}

export interface MapPinEditSession {
  mode: 'location' | 'kiosk-origin' | 'add-new';
  locationId?: string;
  label: string;
  lat: number;
  lng: number;
  hasPickedPoint?: boolean;
}
