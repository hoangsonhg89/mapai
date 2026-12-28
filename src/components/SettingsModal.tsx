import React, {useRef, useState} from 'react';
import {
  Bike,
  BookOpen,
  Car,
  Check,
  Cloud,
  Crosshair,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  LocateFixed,
  Lock,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  type CoordOverrideMap,
  parseLatLngString,
  slugifyLocationName,
} from '../data/locations';
import {DEFAULT_GOONG_MAP_TILES_KEY} from '../utils/goongMapStyle';
import type {
  AppLanguage,
  BasemapStyle,
  DongVanLocation,
  FirebaseSyncStatus,
  GeminiVoiceName,
  GpsStatus,
  KioskOriginConfig,
  KioskSettings,
  UserPosition,
  VehicleMode,
} from '../types';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: 'general' | 'locations' | 'ai-data';
  onClose: () => void;
  settings: KioskSettings;
  onUpdateSettings: (patch: Partial<KioskSettings>) => void;
  ttsError?: string | null;
  isTestingAiVoice?: boolean;
  onTestAiVoice?: () => void;
  aiKnowledge: string;
  onSaveAiKnowledge: (text: string) => void;
  goongApiKey: string;
  onSaveGoongApiKey: (key: string) => void;
  isUsingFallbackBasemap: boolean;
  firebaseSyncStatus: FirebaseSyncStatus;
  onSyncFirebase: () => Promise<void>;
  defaultLocations: DongVanLocation[];
  customLocations: DongVanLocation[];
  coordOverrides: CoordOverrideMap;
  userPosition: UserPosition | null;
  gpsStatus: GpsStatus;
  kioskOrigin: KioskOriginConfig | null;
  onUpdateKioskOrigin: (config: KioskOriginConfig | null) => void;
  onToggleKioskOriginEnabled: (enabled: boolean) => void;
  onStartPickKioskOriginOnMap: () => void;
  onStartPickLocationOnMap: (loc: DongVanLocation) => void;
  onStartAddLocationOnMap: () => void;
  onAddCustomLocation: (loc: DongVanLocation) => void;
  onDeleteCustomLocation: (id: string) => void;
  onUpdateLocationCoords: (id: string, lat: number, lng: number) => void;
  onBatchUpdateLocationCoords: (updates: Record<string, {lat: number; lng: number}>) => void;
  onResetLocationCoords: (id: string) => void;
  onRouteToLocation: (loc: DongVanLocation) => void;
}

const GOONG_REST_KEY_STORAGE_KEY = 'dongvan_goong_rest_api_key_v1';

interface CoordAuditItem {
  id: string;
  name: string;
  currentLat: number;
  currentLng: number;
  status: 'valid' | 'swapped' | 'invalid' | 'drift';
  suggestedLat?: number;
  suggestedLng?: number;
  driftMeters?: number;
  source?: 'format-fix' | 'goong' | 'osm';
  matchedLabel?: string;
}

interface CoordAuditResponse {
  results: CoordAuditItem[];
  summary: {
    total: number;
    validCount: number;
    fixableCount: number;
    goongRestUsed: boolean;
    goongRestUnauthorized: boolean;
  };
}

const VOICES: Array<{id: GeminiVoiceName; labelVi: string; labelEn: string}> = [
  {
    id: 'Aoede',
    labelVi: 'Aoede — Nữ dịu dàng, nhẹ nhàng, thân thiện (Mặc định)',
    labelEn: 'Aoede — Gentle, warm & friendly female (Default)',
  },
  {id: 'Kore', labelVi: 'Kore — Nữ ấm áp, truyền cảm', labelEn: 'Kore — Warm & expressive female'},
  {id: 'Zephyr', labelVi: 'Zephyr — Nữ thanh nhẹ, rõ ràng', labelEn: 'Zephyr — Calm & clear female'},
  {id: 'Fenrir', labelVi: 'Fenrir — Nam trầm ấm, chững chạc', labelEn: 'Fenrir — Deep & steady male'},
  {id: 'Puck', labelVi: 'Puck — Tươi vui, năng động', labelEn: 'Puck — Bright & upbeat'},
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab = 'general',
  onClose,
  settings,
  onUpdateSettings,
  ttsError,
  isTestingAiVoice,
  onTestAiVoice,
  aiKnowledge,
  onSaveAiKnowledge,
  goongApiKey,
  onSaveGoongApiKey,
  isUsingFallbackBasemap,
  firebaseSyncStatus,
  onSyncFirebase,
  defaultLocations,
  customLocations,
  coordOverrides,
  userPosition,
  gpsStatus,
  kioskOrigin,
  onUpdateKioskOrigin,
  onToggleKioskOriginEnabled,
  onStartPickKioskOriginOnMap,
  onStartPickLocationOnMap,
  onStartAddLocationOnMap,
  onAddCustomLocation,
  onDeleteCustomLocation,
  onUpdateLocationCoords,
  onBatchUpdateLocationCoords,
  onResetLocationCoords,
  onRouteToLocation,
}) => {
  const [activeTab, setActiveTab] = useState<'general' | 'locations' | 'ai-data'>(initialTab);
  const [knowledgeDraft, setKnowledgeDraft] = useState(aiKnowledge);
  const [knowledgeNotice, setKnowledgeNotice] = useState<string | null>(null);
  const knowledgeFileInputRef = useRef<HTMLInputElement | null>(null);
  const [goongKeyDraft, setGoongKeyDraft] = useState(goongApiKey);
  const [goongSavedNotice, setGoongSavedNotice] = useState<string | null>(null);
  const [geminiTesting, setGeminiTesting] = useState(false);
  const [geminiTestResult, setGeminiTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [name, setName] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [coordsPaste, setCoordsPaste] = useState('');
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Inline quick coordinate editor state for Featured, Built-in & Custom locations
  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [editPaste, setEditPaste] = useState('');
  const [editLat, setEditLat] = useState('');
  const [editLng, setEditLng] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Kiosk Fixed Origin form state
  const [kioskPaste, setKioskPaste] = useState('');
  const [kioskError, setKioskError] = useState<string | null>(null);

  // Goong Coordinate Auto-Normalization state
  const [goongRestKey, setGoongRestKey] = useState<string>(() => {
    try {
      return localStorage.getItem(GOONG_REST_KEY_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [showGoongRestKeyInput, setShowGoongRestKeyInput] = useState(false);
  const [isAuditingCoords, setIsAuditingCoords] = useState(false);
  const [coordAudit, setCoordAudit] = useState<CoordAuditResponse | null>(null);
  const [coordAuditNotice, setCoordAuditNotice] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setKnowledgeDraft(aiKnowledge);
      setKnowledgeNotice(null);
      setGoongKeyDraft(goongApiKey);
      setGoongSavedNotice(null);
      setGeminiTestResult(null);
      setFormError(null);
      setFormSuccess(null);
      setEditingLocId(null);
      setEditError(null);
      setKioskError(null);
      setCoordAuditNotice(null);
      if (kioskOrigin) {
        setKioskPaste(`${kioskOrigin.lat}, ${kioskOrigin.lng}`);
      } else if (userPosition) {
        setKioskPaste(`${userPosition.lat}, ${userPosition.lng}`);
      } else {
        setKioskPaste('23.2768, 105.3627');
      }
    }
  }, [isOpen, initialTab, aiKnowledge, goongApiKey, kioskOrigin, userPosition]);

  if (!isOpen) return null;
  const isEnglish = settings.speechLang === 'en-US';

  const handleTestGeminiConnection = async () => {
    setGeminiTesting(true);
    setGeminiTestResult(null);
    try {
      const res = await fetch('/api/assistant/test', {method: 'POST'});
      const data = (await res.json()) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
        setGeminiTestResult({
          ok: true,
          message: isEnglish
            ? `Connected to ${data.model || 'gemini-3.5-flash-lite'} (${data.latencyMs ?? 0}ms). Live Mode is ready.`
            : `Kết nối thành công ${data.model || 'gemini-3.5-flash-lite'} (${data.latencyMs ?? 0}ms). Live Mode sẵn sàng.`,
        });
      } else {
        setGeminiTestResult({
          ok: false,
          message:
            data.error ||
            (isEnglish
              ? 'Connection failed. Check GEMINI_API_KEY in Settings > Secrets.'
              : 'Kết nối thất bại. Kiểm tra lại GEMINI_API_KEY trong Settings > Secrets.'),
        });
      }
    } catch {
      setGeminiTestResult({
        ok: false,
        message: isEnglish
          ? 'Cannot reach server to test Gemini AI.'
          : 'Không thể kết nối máy chủ để kiểm tra Gemini AI.',
      });
    } finally {
      setGeminiTesting(false);
    }
  };

  const featuredLocations = defaultLocations.filter((l) => l.isFeatured);
  const standardLocations = defaultLocations.filter((l) => !l.isFeatured);

  const handleCoordsPasteChange = (value: string) => {
    setCoordsPaste(value);
    setFormError(null);
    const parsed = parseLatLngString(value);
    if (parsed) {
      setLatInput(String(parsed.lat));
      setLngInput(String(parsed.lng));
    }
  };

  const handleStartEditCoords = (loc: DongVanLocation) => {
    setEditingLocId(loc.id);
    setEditPaste(`${loc.lat}, ${loc.lng}`);
    setEditLat(String(loc.lat));
    setEditLng(String(loc.lng));
    setEditError(null);
  };

  const handleEditPasteChange = (value: string) => {
    setEditPaste(value);
    setEditError(null);
    const parsed = parseLatLngString(value);
    if (parsed) {
      setEditLat(String(parsed.lat));
      setEditLng(String(parsed.lng));
    }
  };

  const handleSaveEditCoords = (locId: string) => {
    let lat = Number(editLat.trim());
    let lng = Number(editLng.trim());
    if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && editPaste.trim()) {
      const parsed = parseLatLngString(editPaste);
      if (parsed) {
        lat = parsed.lat;
        lng = parsed.lng;
      }
    }
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setEditError(
        isEnglish
          ? 'Invalid coordinates. Paste "lat, lng" from Google Maps.'
          : 'Tọa độ không hợp lệ. Hãy dán dạng "lat, lng" từ Google Maps.'
      );
      return;
    }
    onUpdateLocationCoords(locId, Number(lat.toFixed(6)), Number(lng.toFixed(6)));
    setEditingLocId(null);
    setEditError(null);
  };

  const handleSaveKioskPaste = () => {
    setKioskError(null);
    const parsed = parseLatLngString(kioskPaste);
    if (!parsed) {
      setKioskError(
        isEnglish
          ? 'Invalid coordinates. Paste "lat, lng" from Google Maps.'
          : 'Tọa độ chưa hợp lệ. Hãy dán dạng "lat, lng" từ Google Maps.'
      );
      return;
    }
    onUpdateKioskOrigin({
      enabled: true,
      lat: parsed.lat,
      lng: parsed.lng,
    });
  };

  const handleRunCoordNormalize = async () => {
    const combined = [...defaultLocations, ...customLocations];
    if (combined.length === 0) {
      setCoordAuditNotice(
        isEnglish
          ? 'No locations to check yet. Sync Firebase first.'
          : 'Chưa có địa điểm nào để kiểm tra. Hãy đồng bộ Firebase trước.'
      );
      return;
    }

    const trimmedRestKey = goongRestKey.trim();
    try {
      if (trimmedRestKey) {
        localStorage.setItem(GOONG_REST_KEY_STORAGE_KEY, trimmedRestKey);
      } else {
        localStorage.removeItem(GOONG_REST_KEY_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }

    setIsAuditingCoords(true);
    setCoordAuditNotice(null);
    try {
      const res = await fetch('/api/geocode-normalize', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          locations: combined.map((l) => ({
            id: l.id,
            name: l.name,
            lat: l.lat,
            lng: l.lng,
          })),
          goongRestKey: trimmedRestKey || goongApiKey,
          lookupOnline: true,
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as CoordAuditResponse;
      setCoordAudit(data);
    } catch {
      setCoordAuditNotice(
        isEnglish
          ? 'Could not run coordinate normalization right now. Please try again.'
          : 'Không thể kiểm tra tọa độ lúc này. Vui lòng thử lại.'
      );
    } finally {
      setIsAuditingCoords(false);
    }
  };

  const handleApplyAllNormalized = () => {
    if (!coordAudit) return;
    const updates: Record<string, {lat: number; lng: number}> = {};
    for (const item of coordAudit.results) {
      if (
        item.status !== 'valid' &&
        typeof item.suggestedLat === 'number' &&
        typeof item.suggestedLng === 'number' &&
        Number.isFinite(item.suggestedLat) &&
        Number.isFinite(item.suggestedLng)
      ) {
        updates[item.id] = {lat: item.suggestedLat, lng: item.suggestedLng};
      }
    }
    const count = Object.keys(updates).length;
    if (count === 0) return;
    onBatchUpdateLocationCoords(updates);
    setCoordAudit((prev) =>
      prev
        ? {
            ...prev,
            results: prev.results.map((r) =>
              updates[r.id]
                ? {
                    ...r,
                    currentLat: updates[r.id].lat,
                    currentLng: updates[r.id].lng,
                    status: 'valid',
                  }
                : r
            ),
            summary: {
              ...prev.summary,
              validCount: prev.summary.validCount + count,
              fixableCount: 0,
            },
          }
        : null
    );
    setCoordAuditNotice(
      isEnglish
        ? `Updated coordinates for ${count} locations on the map.`
        : `Đã cập nhật chuẩn hóa tọa độ cho ${count} địa điểm trên bản đồ.`
    );
  };

  const handleApplySingleNormalized = (item: CoordAuditItem) => {
    if (
      typeof item.suggestedLat !== 'number' ||
      typeof item.suggestedLng !== 'number' ||
      !Number.isFinite(item.suggestedLat) ||
      !Number.isFinite(item.suggestedLng)
    ) {
      return;
    }
    onUpdateLocationCoords(item.id, item.suggestedLat, item.suggestedLng);
    setCoordAudit((prev) =>
      prev
        ? {
            ...prev,
            results: prev.results.map((r) =>
              r.id === item.id
                ? {
                    ...r,
                    currentLat: item.suggestedLat!,
                    currentLng: item.suggestedLng!,
                    status: 'valid',
                  }
                : r
            ),
            summary: {
              ...prev.summary,
              validCount: prev.summary.validCount + 1,
              fixableCount: Math.max(0, prev.summary.fixableCount - 1),
            },
          }
        : null
    );
  };

  const handleImportKnowledgeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = (await file.text()).trim();
      if (!content) {
        setKnowledgeNotice(
          isEnglish ? 'Selected file is empty.' : 'File đã chọn không có nội dung.'
        );
        return;
      }
      setKnowledgeDraft((prev) => {
        const base = prev.trim();
        const merged = base ? `${base}\n\n${content}` : content;
        return merged.slice(0, 60000);
      });
      setKnowledgeNotice(
        isEnglish
          ? `Appended "${file.name}" (+${content.length.toLocaleString()} chars). Tap "Save AI Data" to apply.`
          : `Đã nối thêm từ "${file.name}" (+${content.length.toLocaleString()} ký tự). Bấm "Lưu dữ liệu AI" để áp dụng.`
      );
    } catch {
      setKnowledgeNotice(
        isEnglish ? 'Could not read the selected file.' : 'Không thể đọc nội dung file đã chọn.'
      );
    }
  };

  const handleSaveKnowledge = () => {
    const cleaned = knowledgeDraft.trim().slice(0, 60000);
    setKnowledgeDraft(cleaned);
    onSaveAiKnowledge(cleaned);
    setKnowledgeNotice(
      isEnglish
        ? `Saved ${cleaned.length.toLocaleString()} characters! Live Mode will use this immediately.`
        : `Đã lưu ${cleaned.length.toLocaleString()} ký tự! Live Mode sẽ ưu tiên dùng dữ liệu này ngay.`
    );
  };

  const handleAddLocationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError(isEnglish ? 'Please enter a location name.' : 'Vui lòng nhập tên địa điểm.');
      return;
    }

    let lat = Number(latInput.trim());
    let lng = Number(lngInput.trim());

    if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && coordsPaste.trim()) {
      const parsed = parseLatLngString(coordsPaste);
      if (parsed) {
        lat = parsed.lat;
        lng = parsed.lng;
      }
    }

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setFormError(
        isEnglish
          ? 'Invalid coordinates. Enter valid Lat (-90..90) & Lng (-180..180) or paste "lat, lng" from Google Maps.'
          : 'Tọa độ chưa hợp lệ. Hãy nhập Vĩ độ (lat) & Kinh độ (lng) hoặc dán chuỗi "lat, lng" từ Google Maps.'
      );
      return;
    }

    const aliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const newLocation: DongVanLocation = {
      id: slugifyLocationName(trimmedName),
      name: trimmedName,
      shortName: trimmedName,
      aliases,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      description:
        description.trim() ||
        (isEnglish
          ? `Custom destination in Dong Van (${lat.toFixed(4)}, ${lng.toFixed(4)}).`
          : `Địa điểm du lịch tại Đồng Văn (${lat.toFixed(4)}, ${lng.toFixed(4)}).`),
      category: 'Địa điểm tự thêm',
      categoryEn: 'Custom Location',
      categoryGroup: 'tourism',
      defaultBearing: -15,
      defaultPitch: 52,
      defaultZoom: 14.5,
      isCustom: true,
    };

    onAddCustomLocation(newLocation);
    setName('');
    setAliasesInput('');
    setCoordsPaste('');
    setLatInput('');
    setLngInput('');
    setDescription('');
    setFormSuccess(
      isEnglish
        ? `Added "${newLocation.name}"! Try asking about it right away.`
        : `Đã lưu "${newLocation.name}"! Bạn có thể hỏi tên địa điểm này để tự động chỉ đường ngay.`
    );
  };

  const renderEditableLocationRow = (loc: DongVanLocation) => {
    const isEditing = editingLocId === loc.id;
    const hasOverride = Boolean(coordOverrides[loc.id]);

    return (
      <div
        key={loc.id}
        className={`rounded-xl border p-3 transition ${
          loc.isFeatured
            ? 'border-amber-400/35 bg-gradient-to-r from-amber-500/10 via-[#0c0f14]/90 to-[#0c0f14]/90'
            : 'border-white/8 bg-[#0c0f14]/60'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {loc.isFeatured ? (
                <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
              ) : (
                <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
              )}
              <p className="truncate text-sm font-semibold text-[#f5efe6]">
                {isEnglish && loc.nameEn ? loc.nameEn : loc.name}
              </p>
              {loc.isFromFirebase && (
                <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                  Firebase
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#a89f91]">
              {isEnglish ? loc.categoryEn || loc.category : loc.category}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-amber-300/85 tabular-nums">
              {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
              {hasOverride && (
                <span className="ml-1.5 font-sans text-[10px] text-amber-200">
                  ({isEnglish ? 'edited' : 'đã chỉnh'})
                </span>
              )}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onStartPickLocationOnMap(loc);
                onClose();
              }}
              title={
                isEnglish
                  ? 'Drag or click pin directly on satellite map'
                  : 'Chỉnh vị trí ghim trực tiếp trên bản đồ vệ tinh'
              }
              className="flex h-8 items-center gap-1 rounded-lg bg-emerald-500/18 px-2 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/30 whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{isEnglish ? 'Pick on map' : 'Chỉnh ghim'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onRouteToLocation(loc);
                onClose();
              }}
              title={isEnglish ? 'Route here' : 'Chỉ đường tới đây'}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300 transition hover:bg-amber-500/25"
            >
              <Navigation className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => (isEditing ? setEditingLocId(null) : handleStartEditCoords(loc))}
              title={isEnglish ? 'Paste coordinates' : 'Dán / nhập tọa độ'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                isEditing
                  ? 'bg-amber-500 text-[#0c0f14]'
                  : 'bg-white/5 text-[#cfc6b8] hover:bg-white/10 hover:text-white'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            {hasOverride && (
              <button
                type="button"
                onClick={() => onResetLocationCoords(loc.id)}
                title={isEnglish ? 'Reset default coordinates' : 'Khôi phục tọa độ gốc'}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-[#a89f91] transition hover:bg-white/10 hover:text-amber-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {isEditing && (
          <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
            <input
              type="text"
              value={editPaste}
              onChange={(e) => handleEditPasteChange(e.target.value)}
              placeholder={
                isEnglish
                  ? 'Paste "lat, lng" from Google Maps...'
                  : 'Dán nhanh "lat, lng" từ Google Maps...'
              }
              className="min-h-[36px] w-full rounded-lg border border-amber-400/35 bg-[#141925] px-2.5 font-mono text-xs text-[#f5efe6] placeholder-[#7f786b] tabular-nums focus:border-amber-400 focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={editLat}
                onChange={(e) => setEditLat(e.target.value)}
                aria-label="Latitude"
                placeholder="Lat"
                className="min-h-[34px] w-full rounded-lg border border-white/12 bg-[#141925] px-2.5 font-mono text-xs text-[#f5efe6] tabular-nums focus:border-amber-400 focus:outline-none"
              />
              <input
                type="text"
                inputMode="decimal"
                value={editLng}
                onChange={(e) => setEditLng(e.target.value)}
                aria-label="Longitude"
                placeholder="Lng"
                className="min-h-[34px] w-full rounded-lg border border-white/12 bg-[#141925] px-2.5 font-mono text-xs text-[#f5efe6] tabular-nums focus:border-amber-400 focus:outline-none"
              />
            </div>
            {editError && <p className="text-[11px] font-medium text-red-300">{editError}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingLocId(null)}
                className="min-h-[32px] rounded-lg px-2.5 text-xs text-[#b9b0a2] hover:text-white"
              >
                {isEnglish ? 'Cancel' : 'Hủy'}
              </button>
              <button
                type="button"
                onClick={() => handleSaveEditCoords(loc.id)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-[#0c0f14] transition hover:bg-amber-400"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isEnglish ? 'Save Coords' : 'Lưu tọa độ'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-md sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEnglish ? 'Guide & Location Settings' : 'Cài đặt & Quản lý địa điểm'}
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-amber-200/15 bg-[#121620] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-6 pb-4 pt-5">
          <div>
            <p className="text-xs font-medium text-amber-400">
              {isEnglish ? 'Kiosk & Location Manager' : 'Cài đặt điểm thông tin'}
            </p>
            <h3 className="mt-0.5 font-display text-xl font-semibold text-[#f5efe6]">
              {isEnglish ? 'Guide, Map & Locations' : 'Cài đặt & Quản lý Địa điểm'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEnglish ? 'Close' : 'Đóng'}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#b9b0a2] transition hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Tabs (3 Tabs) */}
        <div className="shrink-0 px-6 pt-4">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#0c0f14] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('general')}
              className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'general'
                  ? 'bg-amber-500 text-[#0c0f14]'
                  : 'text-[#cfc6b8] hover:text-white'
              }`}
            >
              {isEnglish ? 'Voice & Map' : 'Giọng & Bản đồ'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('locations')}
              className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'locations'
                  ? 'bg-amber-500 text-[#0c0f14]'
                  : 'text-[#cfc6b8] hover:text-white'
              }`}
            >
              {isEnglish
                ? `Locations (${defaultLocations.length + customLocations.length})`
                : `Địa điểm (${defaultLocations.length + customLocations.length})`}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ai-data')}
              className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'ai-data'
                  ? 'bg-amber-500 text-[#0c0f14]'
                  : 'text-[#cfc6b8] hover:text-white'
              }`}
            >
              {isEnglish ? 'AI Data' : 'Dữ liệu AI'}
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="dark-scroll min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {activeTab === 'general' ? (
            <div className="space-y-5">
              {/* Language Selector (VI / EN) */}
              <div>
                <label className="flex items-center gap-2 text-xs font-medium text-[#cfc6b8]">
                  <Globe className="h-3.5 w-3.5 text-amber-400" />
                  <span>{isEnglish ? 'Language' : 'Ngôn ngữ (Language)'}</span>
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(
                    [
                      {id: 'vi-VN' as AppLanguage, label: 'Tiếng Việt'},
                      {id: 'en-US' as AppLanguage, label: 'English'},
                    ] as const
                  ).map((langOpt) => {
                    const active = settings.speechLang === langOpt.id;
                    return (
                      <button
                        key={langOpt.id}
                        type="button"
                        onClick={() => onUpdateSettings({speechLang: langOpt.id})}
                        className={`flex min-h-[42px] items-center justify-center rounded-xl border text-sm font-medium transition ${
                          active
                            ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                            : 'border-white/10 bg-[#0c0f14]/80 text-[#cfc6b8] hover:border-white/20'
                        }`}
                      >
                        {langOpt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Voice Engine Selector — Default: Gemini AI TTS (gemini-3.8-flash-lite-tts) */}
              <div className="space-y-2.5 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-[#0c0f14]/90 to-[#0c0f14]/90 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                    <Volume2 className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {isEnglish ? 'Voice Engine (Default: Gemini AI)' : 'Nguồn giọng đọc (Mặc định: Giọng AI)'}
                    </span>
                  </p>
                  <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    gemini-3.8-flash-lite-tts
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ultraFastVoice: false})}
                    className={`flex min-h-[42px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition ${
                      !settings.ultraFastVoice
                        ? 'border-amber-400 bg-amber-500/20 text-amber-100 shadow-sm'
                        : 'border-white/10 bg-[#0c0f14]/80 text-[#b9b0a2] hover:border-white/25'
                    }`}
                  >
                    <span className="text-xs font-semibold">
                      {isEnglish ? 'Gemini AI Voice' : 'Giọng AI (Gemini TTS)'}
                    </span>
                    <span className="text-[10px] opacity-80">
                      {isEnglish ? 'Natural WAV 24kHz' : 'Mặc định · WAV 24kHz'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ultraFastVoice: true})}
                    className={`flex min-h-[42px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition ${
                      settings.ultraFastVoice
                        ? 'border-amber-400 bg-amber-500/20 text-amber-100 shadow-sm'
                        : 'border-white/10 bg-[#0c0f14]/80 text-[#b9b0a2] hover:border-white/25'
                    }`}
                  >
                    <span className="flex items-center gap-1 text-xs font-semibold">
                      <Zap className="h-3 w-3 text-amber-400" />
                      <span>{isEnglish ? 'Browser Voice' : 'Giọng trình duyệt'}</span>
                    </span>
                    <span className="text-[10px] opacity-80">
                      {isEnglish ? 'System TTS (0s wait)' : 'Dự phòng hệ thống (0s)'}
                    </span>
                  </button>
                </div>

                <p className="text-[11px] leading-relaxed text-[#b9b0a2]">
                  {!settings.ultraFastVoice
                    ? isEnglish
                      ? 'Plays crystal-clear Gemini AI voice (PCM 24kHz packed to WAV). Errors are shown directly instead of silently switching to system voice.'
                      : 'Phát trực tiếp giọng AI Gemini (đóng gói PCM 24kHz sang WAV trong trẻo). Nếu lỗi sẽ báo rõ trên màn hình, không âm thầm đổi sang giọng hệ thống.'
                    : isEnglish
                      ? 'Using local browser speech synthesis with 0s audio wait.'
                      : 'Đang dùng giọng đọc cục bộ của trình duyệt (không gọi Gemini TTS).'}
                </p>

                {onTestAiVoice && (
                  <button
                    type="button"
                    disabled={isTestingAiVoice}
                    onClick={onTestAiVoice}
                    className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/25 disabled:opacity-60"
                  >
                    {isTestingAiVoice ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {isTestingAiVoice
                        ? isEnglish
                          ? 'Generating / Playing voice...'
                          : 'Đang tạo & phát giọng đọc...'
                        : isEnglish
                          ? `Test Voice (${settings.voice})`
                          : `Nghe thử giọng ${!settings.ultraFastVoice ? `AI (${settings.voice})` : 'trình duyệt'}`}
                    </span>
                  </button>
                )}

                {ttsError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-red-400/35 bg-red-950/60 px-2.5 py-2 text-[11px] font-medium leading-snug text-red-200"
                  >
                    {ttsError}
                  </p>
                )}
              </div>

              {/* Gemini AI (Live Mode) Server-Side Connection Verification */}
              <div className="space-y-2.5 rounded-xl border border-emerald-400/25 bg-[#0c0f14]/85 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f5efe6]">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    <span>
                      {isEnglish
                        ? 'Gemini AI Connection (Live Mode)'
                        : 'Kết nối Gemini AI (Live Mode)'}
                    </span>
                  </div>
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    gemini-3.5-flash-lite
                  </span>
                </div>

                <p className="text-[11px] leading-relaxed text-[#9c9487]">
                  {isEnglish
                    ? 'API key is securely managed server-side via the GEMINI_API_KEY secret (AI Studio Settings > Secrets) and never exposed to the browser.'
                    : 'Gemini API Key được bảo mật hoàn toàn ở phía máy chủ qua biến môi trường GEMINI_API_KEY (Settings > Secrets), không lưu trên trình duyệt.'}
                </p>

                <button
                  type="button"
                  disabled={geminiTesting}
                  onClick={() => void handleTestGeminiConnection()}
                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60"
                >
                  {geminiTesting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {geminiTesting
                      ? isEnglish
                        ? 'Testing Gemini connection...'
                        : 'Đang kiểm tra kết nối...'
                      : isEnglish
                        ? 'Test Gemini Connection'
                        : 'Kiểm tra kết nối Gemini AI'}
                  </span>
                </button>

                {geminiTestResult && (
                  <p
                    role={geminiTestResult.ok ? 'status' : 'alert'}
                    className={`text-[11px] font-medium leading-snug ${
                      geminiTestResult.ok ? 'text-emerald-300' : 'text-red-300'
                    }`}
                  >
                    {geminiTestResult.message}
                  </p>
                )}
              </div>

              {/* Firebase Firestore Live Sync & Offline Cache Card */}
              <div className="space-y-2.5 rounded-xl border border-sky-400/25 bg-[#0c0f14]/85 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f5efe6]">
                    <Cloud className="h-4 w-4 text-sky-400" />
                    <span>
                      {isEnglish
                        ? 'Firebase Firestore Data Sync'
                        : 'Đồng bộ dữ liệu Firebase Firestore'}
                    </span>
                  </div>
                  <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                    dongvanmap/config
                  </span>
                </div>

                <p className="text-[11px] leading-relaxed text-[#9c9487]">
                  {isEnglish
                    ? 'Automatically loads locations & configuration on startup and keeps a local offline copy in browser storage.'
                    : 'Tự động tải địa điểm & cấu hình khi mở ứng dụng, đồng thời lưu bản sao ngoại tuyến để chạy mượt khi mất mạng.'}
                </p>

                <button
                  type="button"
                  disabled={firebaseSyncStatus.phase === 'syncing'}
                  onClick={() => void onSyncFirebase()}
                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60"
                >
                  {firebaseSyncStatus.phase === 'syncing' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {firebaseSyncStatus.phase === 'syncing'
                      ? isEnglish
                        ? 'Syncing from Firebase...'
                        : 'Đang đồng bộ từ Firebase...'
                      : isEnglish
                        ? 'Sync from Firebase Now'
                        : 'Đồng bộ từ Firebase ngay'}
                  </span>
                </button>

                <div
                  role={firebaseSyncStatus.phase === 'error' ? 'alert' : 'status'}
                  className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                    firebaseSyncStatus.phase === 'synced'
                      ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                      : firebaseSyncStatus.phase === 'error'
                        ? 'border-red-400/30 bg-red-500/10 text-red-200'
                        : firebaseSyncStatus.phase === 'cached'
                          ? 'border-amber-400/25 bg-amber-500/10 text-amber-200'
                          : 'border-white/10 bg-white/5 text-[#cfc6b8]'
                  }`}
                >
                  <p className="font-medium">{firebaseSyncStatus.message}</p>
                  {firebaseSyncStatus.syncedAt && (
                    <p className="mt-0.5 font-mono text-[10px] opacity-80">
                      {isEnglish ? 'Last synced: ' : 'Cập nhật gần nhất: '}
                      {new Date(firebaseSyncStatus.syncedAt).toLocaleString(
                        isEnglish ? 'en-US' : 'vi-VN'
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Voice Persona */}
              <div className={settings.ultraFastVoice ? 'opacity-65' : ''}>
                <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#cfc6b8]">
                  <span className="flex items-center gap-2">
                    <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                    <span>{isEnglish ? 'AI Tour Guide Voice (Gemini TTS)' : 'Giọng đọc AI Gemini (TTS)'}</span>
                  </span>
                </label>
                <div className="mt-2 grid grid-cols-1 gap-2">
                  {VOICES.map((v) => {
                    const active = settings.voice === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => onUpdateSettings({voice: v.id})}
                        className={`flex min-h-[42px] items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm transition ${
                          active
                            ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                            : 'border-white/10 bg-[#0c0f14]/80 text-[#cfc6b8] hover:border-white/20'
                        }`}
                      >
                        <span>{isEnglish ? v.labelEn : v.labelVi}</span>
                        {active && <span className="text-xs font-semibold text-amber-400">✓</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Default Vehicle */}
              <div>
                <label className="text-xs font-medium text-[#cfc6b8]">
                  {isEnglish ? 'Default Travel Mode' : 'Phương tiện chạy trên bản đồ'}
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(
                    [
                      {id: 'car' as VehicleMode, icon: Car, vi: 'Ô tô', en: 'Car'},
                      {id: 'motorbike' as VehicleMode, icon: Bike, vi: 'Xe máy', en: 'Motorbike'},
                    ] as const
                  ).map(({id, icon: Icon, vi, en}) => {
                    const active = settings.vehicle === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onUpdateSettings({vehicle: id})}
                        className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-medium transition ${
                          active
                            ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                            : 'border-white/10 bg-[#0c0f14]/80 text-[#cfc6b8] hover:border-white/20'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        <span>{isEnglish ? en : vi}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Basemap Style (Goong Maps) */}
              <div>
                <label className="flex items-center gap-2 text-xs font-medium text-[#cfc6b8]">
                  <Layers className="h-3.5 w-3.5 text-amber-400" />
                  <span>{isEnglish ? 'Goong Maps Layer' : 'Lớp nền bản đồ Goong Maps'}</span>
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(
                    [
                      {id: 'street' as BasemapStyle, vi: 'Đường phố (Goong)', en: 'Street (Goong)'},
                      {id: 'satellite' as BasemapStyle, vi: 'Vệ tinh (Goong)', en: 'Satellite (Goong)'},
                    ] as const
                  ).map(({id, vi, en}) => {
                    const active = settings.basemap === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onUpdateSettings({basemap: id})}
                        className={`flex min-h-[44px] items-center justify-center rounded-xl border text-sm font-medium transition ${
                          active
                            ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                            : 'border-white/10 bg-[#0c0f14]/80 text-[#cfc6b8] hover:border-white/20'
                        }`}
                      >
                        {isEnglish ? en : vi}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Always Show Glowing Pins for User-Added Custom Places (Default ON) */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-orange-500/8 to-[#0c0f14]/90 px-4 py-3">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
                    <Star className="h-4 w-4 shrink-0 fill-amber-400 text-amber-400" />
                    <span>
                      {isEnglish
                        ? 'Always show glowing pins (Firebase, Featured & Custom)'
                        : 'Luôn hiện ghim phát sáng (Firebase, Ưu tiên & Tự thêm)'}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#b9b0a2]">
                    {isEnglish
                      ? 'Keep gold (stay/dining/featured) and cyan (sightseeing) pulsing pins visible on Goong Maps. Labels appear on zoom-in or tap.'
                      : 'Hiển thị sẵn ghim vòng sáng màu vàng (lưu trú/ăn uống/ưu tiên) và xanh ngọc (tham quan) từ Firebase & tự thêm. Tên chỉ hiện khi phóng to hoặc chạm.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.alwaysShowCustomPins}
                  onClick={() =>
                    onUpdateSettings({alwaysShowCustomPins: !settings.alwaysShowCustomPins})
                  }
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                    settings.alwaysShowCustomPins ? 'bg-amber-500' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[#0c0f14] shadow transition-transform ${
                      settings.alwaysShowCustomPins ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Goong Maps Tiles Key Configuration */}
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0c0f14]/85 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="goong-tiles-key-input"
                    className="flex items-center gap-1.5 text-xs font-semibold text-[#f5efe6]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    <span>{isEnglish ? 'Goong Maps Configuration' : 'Cấu hình Goong Maps'}</span>
                  </label>
                  {goongKeyDraft.trim() !== DEFAULT_GOONG_MAP_TILES_KEY && (
                    <button
                      type="button"
                      onClick={() => {
                        setGoongKeyDraft(DEFAULT_GOONG_MAP_TILES_KEY);
                        onSaveGoongApiKey(DEFAULT_GOONG_MAP_TILES_KEY);
                        setGoongSavedNotice(
                          isEnglish
                            ? 'Restored default Goong Map Tiles Key.'
                            : 'Đã khôi phục Goong Map Tiles Key mặc định.'
                        );
                      }}
                      className="text-[11px] font-medium text-amber-300/90 hover:text-amber-200"
                    >
                      {isEnglish ? 'Use default' : 'Dùng key mặc định'}
                    </button>
                  )}
                </div>

                <p className="text-[11px] leading-relaxed text-[#9c9487]">
                  {isEnglish
                    ? 'Goong Map Tiles Key (stored in localStorage). OSRM routing remains free and unchanged.'
                    : 'Nhập Goong Map Tiles Key (lưu trong trình duyệt). Hệ thống chỉ đường OSRM miễn phí vẫn giữ nguyên.'}
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="goong-tiles-key-input"
                    type="text"
                    value={goongKeyDraft}
                    onChange={(e) => {
                      setGoongKeyDraft(e.target.value);
                      setGoongSavedNotice(null);
                    }}
                    placeholder="Goong Map Tiles Key..."
                    spellCheck={false}
                    className="min-h-[38px] flex-1 rounded-xl border border-white/12 bg-[#141925] px-3 font-mono text-xs text-[#f5efe6] placeholder-[#7f786b] focus:border-amber-400/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = goongKeyDraft.trim() || DEFAULT_GOONG_MAP_TILES_KEY;
                      setGoongKeyDraft(next);
                      onSaveGoongApiKey(next);
                      setGoongSavedNotice(
                        isEnglish
                          ? 'Saved & applied Goong Map Tiles Key!'
                          : 'Đã lưu & áp dụng Goong Map Tiles Key!'
                      );
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-[#0c0f14] transition hover:bg-amber-400 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{isEnglish ? 'Save & Apply' : 'Lưu & Áp dụng'}</span>
                  </button>
                </div>

                {isUsingFallbackBasemap && (
                  <p role="alert" className="text-[11px] font-medium text-amber-300">
                    {isEnglish
                      ? 'Goong key failed or reached quota — safely displaying built-in fallback basemap.'
                      : 'Goong Key hiện bị lỗi hoặc hết hạn mức — đang tự động hiển thị bản đồ nền dự phòng an toàn.'}
                  </p>
                )}

                {goongSavedNotice && (
                  <p role="status" className="text-[11px] font-medium text-emerald-300">
                    {goongSavedNotice}
                  </p>
                )}
              </div>

              {/* Auto Speak Toggle */}
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0c0f14]/80 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-[#f5efe6]">
                    {isEnglish ? 'Auto-play AI voice' : 'Tự động đọc lời tư vấn'}
                  </p>
                  <p className="text-xs text-[#9c9487]">
                    {isEnglish
                      ? 'Natural AI speech with automatic browser fallback'
                      : 'Ưu tiên giọng AI tự nhiên, tự dự phòng giọng trình duyệt'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autoSpeak}
                  onClick={() => onUpdateSettings({autoSpeak: !settings.autoSpeak})}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                    settings.autoSpeak ? 'bg-amber-500' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[#0c0f14] shadow transition-transform ${
                      settings.autoSpeak ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          ) : activeTab === 'locations' ? (
            <div className="space-y-5">
              {/* Fixed Standing Position (Kiosk Mode) & Live GPS Origin Control */}
              <div className="space-y-3 rounded-2xl border border-sky-400/30 bg-gradient-to-br from-sky-500/10 via-[#0c111a] to-[#0c0f14] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-sky-200">
                      <LocateFixed className="h-4 w-4 text-sky-400" />
                      <span>
                        {isEnglish
                          ? 'Fixed Standing Position (Kiosk Mode)'
                          : 'Đặt cố định vị trí đang đứng (Chế độ Kiosk)'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#b5c2cf]">
                      {kioskOrigin?.enabled
                        ? isEnglish
                          ? `Active fixed origin: ${kioskOrigin.lat.toFixed(5)}, ${kioskOrigin.lng.toFixed(5)}`
                          : `Đang dùng vị trí Kiosk cố định: ${kioskOrigin.lat.toFixed(5)}, ${kioskOrigin.lng.toFixed(5)}`
                        : userPosition?.source === 'gps'
                          ? isEnglish
                            ? `Using live browser GPS: ${userPosition.lat.toFixed(5)}, ${userPosition.lng.toFixed(5)}`
                            : `Đang dùng GPS trình duyệt: ${userPosition.lat.toFixed(5)}, ${userPosition.lng.toFixed(5)}`
                          : gpsStatus === 'locating'
                            ? isEnglish
                              ? 'Locating browser GPS...'
                              : 'Đang lấy tọa độ GPS trình duyệt...'
                            : isEnglish
                              ? 'No GPS permission — defaulting to Old Quarter unless Kiosk Mode is enabled.'
                              : 'Chưa có GPS — đang dự phòng từ Phố cổ Đồng Văn (bật chế độ này nếu máy không có GPS).'}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(kioskOrigin?.enabled)}
                    onClick={() => onToggleKioskOriginEnabled(!kioskOrigin?.enabled)}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                      kioskOrigin?.enabled ? 'bg-sky-500' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-[#0c0f14] shadow transition-transform ${
                        kioskOrigin?.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={kioskPaste}
                    onChange={(e) => {
                      setKioskPaste(e.target.value);
                      setKioskError(null);
                    }}
                    placeholder="23.2768, 105.3627"
                    className="min-h-[38px] flex-1 rounded-xl border border-sky-400/25 bg-[#121926] px-3 font-mono text-xs text-[#f5efe6] placeholder-[#7f8c9b] tabular-nums focus:border-sky-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveKioskPaste}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-sky-500 px-3 text-xs font-semibold text-[#06121d] transition hover:bg-sky-400 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{isEnglish ? 'Set Coords' : 'Đặt tọa độ'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onStartPickKioskOriginOnMap();
                      onClose();
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 whitespace-nowrap"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    <span>{isEnglish ? 'Pick on map' : 'Chấm trên bản đồ'}</span>
                  </button>
                </div>

                {kioskError && <p className="text-[11px] font-medium text-red-300">{kioskError}</p>}
              </div>

              {/* Goong Auto-Normalize Coordinates Tool */}
              <div className="space-y-3 rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/10 via-[#10141e] to-[#0c0f14] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
                      <Zap className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>
                        {isEnglish
                          ? 'Auto-Normalize Coordinates (Goong)'
                          : 'Tự động chuẩn hóa tọa độ (Goong)'}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#b9b0a2]">
                      {isEnglish
                        ? 'Audit Firebase & custom coordinates for lat/lng swaps or drift and look up verified positions in Dong Van.'
                        : 'Kiểm tra tọa độ Firebase bị sai định dạng/đảo chiều và tra cứu lại tọa độ theo tên quán tại Đồng Văn để cập nhật hàng loạt.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isAuditingCoords}
                    onClick={() => void handleRunCoordNormalize()}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-[#0c0f14] transition hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isAuditingCoords ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    <span>
                      {isAuditingCoords
                        ? isEnglish
                          ? 'Checking & looking up coordinates...'
                          : 'Đang kiểm tra & tra cứu tọa độ...'
                        : isEnglish
                          ? 'Auto-Normalize Coordinates (Goong)'
                          : 'Tự động chuẩn hóa tọa độ (Goong)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowGoongRestKeyInput((v) => !v)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-[#dfd6c7] transition hover:bg-white/10 whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    <span>{isEnglish ? 'REST Key' : 'REST Key'}</span>
                  </button>
                </div>

                {showGoongRestKeyInput && (
                  <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0c0f14]/80 p-3">
                    <label className="block text-[11px] font-medium text-[#cfc6b8]">
                      {isEnglish
                        ? 'Goong REST API Key (optional — separate from Map Tiles Key; OSM fallback runs automatically if blank)'
                        : 'Goong REST API Key (tùy chọn — khác với Map Tiles Key; nếu để trống sẽ tự dùng nguồn dự phòng OSM)'}
                    </label>
                    <input
                      type="text"
                      value={goongRestKey}
                      onChange={(e) => setGoongRestKey(e.target.value)}
                      placeholder={
                        isEnglish ? 'Paste Goong REST API Key...' : 'Dán Goong REST API Key...'
                      }
                      className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#141925] px-3 font-mono text-xs text-[#f5efe6] placeholder-[#7f786b] focus:border-amber-400/60 focus:outline-none"
                    />
                  </div>
                )}

                {coordAuditNotice && (
                  <p role="status" className="text-xs font-medium text-emerald-300">
                    {coordAuditNotice}
                  </p>
                )}

                {coordAudit && (
                  <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0c0f14]/85 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-[#dfd6c7] tabular-nums">
                        <span className="font-semibold text-emerald-300">
                          {coordAudit.summary.validCount}/{coordAudit.summary.total}{' '}
                          {isEnglish ? 'valid' : 'hợp lệ'}
                        </span>
                        <span aria-hidden="true" className="text-white/25">
                          ·
                        </span>
                        <span className="font-semibold text-amber-300">
                          {coordAudit.summary.fixableCount}{' '}
                          {isEnglish ? 'suggested updates' : 'gợi ý cập nhật'}
                        </span>
                      </div>

                      {coordAudit.summary.fixableCount > 0 && (
                        <button
                          type="button"
                          onClick={handleApplyAllNormalized}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-[#05120d] transition hover:bg-emerald-400 whitespace-nowrap"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {isEnglish
                              ? `Apply all (${coordAudit.summary.fixableCount})`
                              : `Áp dụng tất cả (${coordAudit.summary.fixableCount})`}
                          </span>
                        </button>
                      )}
                    </div>

                    {coordAudit.summary.goongRestUnauthorized && !coordAudit.summary.goongRestUsed && (
                      <p className="text-[11px] leading-relaxed text-[#9c9487]">
                        {isEnglish
                          ? 'Your current Goong key is Map Tiles only — checked using OpenStreetMap Nominatim. Add a Goong REST API Key above to query Goong Places directly.'
                          : 'Key hiện tại chỉ dùng cho Map Tiles nên đã tự động tra cứu qua OpenStreetMap. Bạn có thể bấm "REST Key" để dán Goong REST API Key nếu muốn tra trực tiếp từ Goong Places.'}
                      </p>
                    )}

                    {coordAudit.results.filter((r) => r.status !== 'valid').length > 0 ? (
                      <div className="dark-scroll max-h-48 space-y-1.5 overflow-y-auto pr-1">
                        {coordAudit.results
                          .filter((r) => r.status !== 'valid')
                          .map((item) => {
                            const hasSuggestion =
                              typeof item.suggestedLat === 'number' &&
                              typeof item.suggestedLng === 'number';
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#141925]/90 px-2.5 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-[#f5efe6]">{item.name}</p>
                                  <p className="mt-0.5 font-mono text-[10px] text-[#a89f91] tabular-nums">
                                    {item.currentLat.toFixed(5)}, {item.currentLng.toFixed(5)}
                                    {hasSuggestion && (
                                      <>
                                        {' → '}
                                        <span className="text-amber-300">
                                          {item.suggestedLat!.toFixed(5)},{' '}
                                          {item.suggestedLng!.toFixed(5)}
                                        </span>
                                      </>
                                    )}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-[#9c9487]">
                                    {item.status === 'swapped'
                                      ? isEnglish
                                        ? 'Swapped lat/lng detected'
                                        : 'Phát hiện đảo ngược lat/lng'
                                      : item.status === 'invalid'
                                        ? isEnglish
                                          ? 'Outside Dong Van bounds'
                                          : 'Ngoài phạm vi Đồng Văn'
                                        : isEnglish
                                          ? `Drift ~${item.driftMeters}m (${item.source === 'goong' ? 'Goong' : 'OSM'})`
                                          : `Lệch ~${item.driftMeters}m (${item.source === 'goong' ? 'Goong' : 'OSM'})`}
                                  </p>
                                </div>

                                {hasSuggestion && (
                                  <button
                                    type="button"
                                    onClick={() => handleApplySingleNormalized(item)}
                                    className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500 hover:text-[#0c0f14] whitespace-nowrap"
                                  >
                                    <Check className="h-3 w-3" />
                                    <span>{isEnglish ? 'Apply' : 'Áp dụng'}</span>
                                  </button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    ) : (
                      <p className="text-xs text-emerald-300/90">
                        {isEnglish
                          ? 'All coordinates are properly formatted and within Dong Van Plateau!'
                          : 'Tất cả tọa độ đều chuẩn định dạng và nằm chính xác trong khu vực Đồng Văn!'}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Featured Priority Locations from Firebase Firestore */}
              {featuredLocations.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      <span>
                        {isEnglish
                          ? `Firebase Featured & Business Picks (${featuredLocations.length})`
                          : `Địa điểm Ưu tiên từ Firebase (${featuredLocations.length})`}
                      </span>
                    </p>
                    <span className="text-[11px] text-emerald-300/90">
                      {isEnglish ? 'Drag pin on satellite map' : 'Chỉnh ghim trực tiếp trên bản đồ'}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {featuredLocations.map(renderEditableLocationRow)}
                  </div>
                </div>
              )}

              {/* Add New Location Form + Direct Click-on-Map Trigger */}
              <form
                onSubmit={handleAddLocationSubmit}
                className="space-y-3 rounded-2xl border border-amber-200/15 bg-[#0c0f14]/85 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#f5efe6]">
                    <Plus className="h-4 w-4 text-amber-400" />
                    <span>
                      {isEnglish ? 'Add New Location' : 'Thêm địa điểm mới'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onStartAddLocationOnMap();
                      onClose();
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-semibold text-[#0c0f14] transition hover:bg-amber-400 whitespace-nowrap"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    <span>
                      {isEnglish ? '+ Pick New Point on Map' : '+ Chấm điểm mới trên bản đồ'}
                    </span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#cfc6b8]">
                    {isEnglish ? 'Location Name *' : 'Tên địa điểm *'}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={isEnglish ? 'e.g. Lo Lo Chai Village' : 'VD: Làng Lô Lô Chải'}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-white/12 bg-[#141925] px-3 text-sm text-[#f5efe6] placeholder-[#7f786b] focus:border-amber-400/60 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#cfc6b8]">
                    {isEnglish
                      ? 'Other Names / Aliases (comma-separated)'
                      : 'Tên gọi khác (cách nhau bằng dấu phẩy)'}
                  </label>
                  <input
                    type="text"
                    value={aliasesInput}
                    onChange={(e) => setAliasesInput(e.target.value)}
                    placeholder={
                      isEnglish
                        ? 'lo lo chai, northern village, fairy village'
                        : 'lo lo chai, bản lô lô, làng cổ tích cực bắc'
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-white/12 bg-[#141925] px-3 text-sm text-[#f5efe6] placeholder-[#7f786b] focus:border-amber-400/60 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-amber-300/90">
                    {isEnglish
                      ? 'Quick Paste from Google Maps ("lat, lng")'
                      : 'Dán nhanh tọa độ Google Maps ("lat, lng")'}
                  </label>
                  <input
                    type="text"
                    value={coordsPaste}
                    onChange={(e) => handleCoordsPasteChange(e.target.value)}
                    placeholder="23.3629, 105.3186"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-amber-400/25 bg-[#141925] px-3 font-mono text-sm text-[#f5efe6] placeholder-[#7f786b] tabular-nums focus:border-amber-400/70 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-[#cfc6b8]">
                      {isEnglish ? 'Latitude (lat) *' : 'Vĩ độ (lat) *'}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      placeholder="23.3629"
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-white/12 bg-[#141925] px-3 font-mono text-sm text-[#f5efe6] placeholder-[#7f786b] tabular-nums focus:border-amber-400/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#cfc6b8]">
                      {isEnglish ? 'Longitude (lng) *' : 'Kinh độ (lng) *'}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      placeholder="105.3186"
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-white/12 bg-[#141925] px-3 font-mono text-sm text-[#f5efe6] placeholder-[#7f786b] tabular-nums focus:border-amber-400/60 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#cfc6b8]">
                    {isEnglish ? 'Short Description' : 'Mô tả ngắn'}
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={
                      isEnglish
                        ? 'Traditional village beneath Lung Cu Flagpole with rammed-earth houses and highland cafes...'
                        : 'Bản làng cổ tích dưới chân Cột cờ Lũng Cú với nhà trình tường và cà phê Cực Bắc...'
                    }
                    className="mt-1 w-full resize-none rounded-xl border border-white/12 bg-[#141925] px-3 py-2 text-sm text-[#f5efe6] placeholder-[#7f786b] focus:border-amber-400/60 focus:outline-none"
                  />
                </div>

                {formError && (
                  <p role="alert" className="text-xs font-medium text-red-300">
                    {formError}
                  </p>
                )}
                {formSuccess && (
                  <p role="status" className="text-xs font-medium text-amber-300">
                    {formSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-[#0c0f14] transition hover:bg-amber-400"
                >
                  <Plus className="h-4 w-4" />
                  <span>
                    {isEnglish ? 'Save Location to Map & AI' : 'Lưu địa điểm vào bản đồ & AI'}
                  </span>
                </button>
              </form>

              {/* Saved Custom Locations List */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#cfc6b8]">
                  {isEnglish
                    ? `Custom Saved Locations (${customLocations.length})`
                    : `Địa điểm bạn đã thêm (${customLocations.length})`}
                </p>

                {customLocations.length === 0 ? (
                  <p className="rounded-xl border border-white/8 bg-[#0c0f14]/50 px-3.5 py-3 text-xs text-[#9c9487]">
                    {isEnglish
                      ? 'No custom locations yet. Add any homestay, cafe, or viewpoint above — AI and routing will recognize it immediately.'
                      : 'Chưa có địa điểm tự thêm nào. Hãy thêm quán cà phê, homestay hoặc điểm check-in ở trên để bản đồ và AI nhận diện ngay.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {customLocations.map((loc) => (
                      <div
                        key={loc.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-amber-400/20 bg-[#0c0f14]/85 p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <p className="truncate text-sm font-semibold text-[#f5efe6]">
                              {loc.name}
                            </p>
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-amber-300/80 tabular-nums">
                            {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                            {loc.aliases.length > 0 && (
                              <span className="font-sans text-[#9c9487]">
                                {' '}
                                · {loc.aliases.join(', ')}
                              </span>
                            )}
                          </p>
                          {loc.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-[#b9b0a2]">
                              {loc.description}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onStartPickLocationOnMap(loc);
                              onClose();
                            }}
                            title={
                              isEnglish
                                ? 'Adjust pin on satellite map'
                                : 'Chỉnh vị trí ghim trên bản đồ'
                            }
                            className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/18 text-emerald-300 transition hover:bg-emerald-500/30"
                          >
                            <Crosshair className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onRouteToLocation(loc);
                              onClose();
                            }}
                            title={isEnglish ? 'Route here' : 'Chỉ đường tới đây'}
                            className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300 transition hover:bg-amber-500/25"
                          >
                            <Navigation className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteCustomLocation(loc.id)}
                            title={isEnglish ? 'Delete' : 'Xóa'}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#a89f91] transition hover:bg-red-500/15 hover:text-red-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Other Synced Locations from Firebase Firestore */}
              <div className="space-y-2 border-t border-white/10 pt-3">
                <p className="text-xs font-medium text-[#9c9487]">
                  {isEnglish
                    ? `Firebase Synced Locations (${standardLocations.length})`
                    : `Địa điểm khác từ Firebase (${standardLocations.length})`}
                </p>
                {standardLocations.length === 0 && featuredLocations.length === 0 ? (
                  <p className="rounded-xl border border-white/8 bg-[#0c0f14]/50 px-3.5 py-3 text-xs text-[#9c9487]">
                    {isEnglish
                      ? 'No Firebase locations synced yet. Open the first tab and tap "Sync from Firebase now".'
                      : 'Chưa có địa điểm nào từ Firebase. Hãy mở tab đầu tiên và bấm "Đồng bộ từ Firebase ngay".'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {standardLocations.map(renderEditableLocationRow)}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Strict Topic Lock Toggle (Default ON) */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-[#0c0f14]/90 to-[#0c0f14]/90 px-4 py-3.5">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
                    <Lock className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {isEnglish
                        ? 'Strict Topic Lock (No Off-Topic Rambling)'
                        : 'Khóa chủ đề chặt (Không trả lời lan man)'}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#b9b0a2]">
                    {isEnglish
                      ? 'Politely refuses questions unrelated to Dong Van travel, directions, or your saved services.'
                      : 'Từ chối gọn các câu hỏi ngoài du lịch Đồng Văn, chỉ đường hoặc dữ liệu dịch vụ bạn đã nạp.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.strictTopicLock}
                  onClick={() => onUpdateSettings({strictTopicLock: !settings.strictTopicLock})}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                    settings.strictTopicLock ? 'bg-amber-500' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[#0c0f14] shadow transition-transform ${
                      settings.strictTopicLock ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Owner Custom Knowledge Base Editor + File Import */}
              <div className="space-y-2.5 rounded-2xl border border-white/10 bg-[#0c0f14]/85 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="ai-knowledge-textarea"
                    className="flex items-center gap-1.5 text-sm font-semibold text-[#f5efe6]"
                  >
                    <BookOpen className="h-4 w-4 text-amber-400" />
                    <span>
                      {isEnglish ? 'Custom Knowledge Data' : 'Dữ liệu kiến thức riêng cho AI'}
                    </span>
                  </label>

                  <input
                    ref={knowledgeFileInputRef}
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    onChange={(e) => void handleImportKnowledgeFile(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => knowledgeFileInputRef.current?.click()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-[#f5efe6] transition hover:border-amber-400/50 hover:bg-amber-500/12 hover:text-amber-200 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5 text-amber-400" />
                    <span>{isEnglish ? 'Import .txt / .md' : 'Nhập file .txt / .md'}</span>
                  </button>
                </div>

                <p className="text-xs leading-relaxed text-[#9c9487]">
                  {isEnglish
                    ? 'Paste room rates, restaurant menus, opening hours, ticket prices, contact numbers, or mountain pass tips. Live Mode will prioritize this data verbatim.'
                    : 'Gõ hoặc dán bảng giá phòng, món ngon, giờ mở cửa, giá vé tham quan, số điện thoại liên hệ, lưu ý đường đèo... Live Mode sẽ ưu tiên lấy chính xác từ đây.'}
                </p>

                <textarea
                  id="ai-knowledge-textarea"
                  rows={10}
                  maxLength={60000}
                  value={knowledgeDraft}
                  onChange={(e) => {
                    setKnowledgeDraft(e.target.value);
                    setKnowledgeNotice(null);
                  }}
                  placeholder={
                    isEnglish
                      ? 'Example:\n- CND Hostel: Dorm 150k/night, Private room 450k-600k, check-in 14:00, hotline 09xx...\n- CND Restaurant: Black chicken hotpot 350k, open 10:00-22:00.\n- Tong Penh Coffee & Pub: Open 07:00-23:00, live acoustic weekends.\n- Lung Cu Flagpole ticket: 40k/person, electric shuttle 15k.'
                      : 'VD:\n- CND Hostel: Phòng dorm 150k/đêm, phòng riêng 450k–600k, check-in 14h, hotline 09xx...\n- CND Restaurant: Lẩu gà đen 350k, thắng cố, mở cửa 10h–22h.\n- Tông Pênh Coffee & Pub: Mở 7h–23h, nhạc acoustic cuối tuần.\n- Giá vé Cột cờ Lũng Cú: 40k/người, xe điện 15k/lượt.'
                  }
                  className="dark-scroll min-h-[220px] w-full resize-y rounded-xl border border-white/15 bg-[#141925] p-3 text-xs leading-relaxed text-[#f5efe6] placeholder-[#787166] focus:border-amber-400/70 focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px] text-[#a89f91]">
                    <span className="font-mono tabular-nums text-amber-300">
                      {isEnglish
                        ? `Saved: ${aiKnowledge.length.toLocaleString()} chars`
                        : `Đã lưu: ${aiKnowledge.length.toLocaleString()} ký tự`}
                    </span>
                    {knowledgeDraft.trim() !== aiKnowledge && (
                      <span className="ml-2 font-mono tabular-nums text-[#cfc6b8]">
                        ·{' '}
                        {isEnglish
                          ? `Draft: ${knowledgeDraft.trim().length.toLocaleString()} / 60,000`
                          : `Đang soạn: ${knowledgeDraft.trim().length.toLocaleString()} / 60.000`}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveKnowledge}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-[#0c0f14] transition hover:bg-amber-400 active:scale-95 whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{isEnglish ? 'Save AI Data' : 'Lưu dữ liệu AI'}</span>
                  </button>
                </div>

                {knowledgeNotice && (
                  <p role="status" className="text-[11px] font-medium text-emerald-300">
                    {knowledgeNotice}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-white/10 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] w-full rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-[#f5efe6] transition hover:bg-white/15"
          >
            {isEnglish ? 'Done' : 'Đóng'}
          </button>
        </div>
      </div>
    </div>
  );
};
