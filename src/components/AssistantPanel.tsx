import React, {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Navigation,
  Send,
  VolumeX,
  X,
} from 'lucide-react';
import {isVirtualOriginId} from '../data/locations';
import {formatDuration} from '../utils/routeUtils';
import type {AppLanguage, DongVanLocation, RouteData, VehicleMode} from '../types';

interface AssistantPanelProps {
  language: AppLanguage;
  liveMode: boolean;
  awaitingFirstGesture: boolean;
  onToggleLiveMode: () => void;
  subtitleText: string;
  isThinking: boolean;
  errorMsg: string | null;
  onClearError?: () => void;
  isListening: boolean;
  interimTranscript: string;
  sttError: string | null;
  ttsError?: string | null;
  isSpeaking: boolean;
  isTtsLoading: boolean;
  routeData: RouteData | null;
  vehicleMode: VehicleMode;
  locationsById: Record<string, DongVanLocation>;
  onToggleMic: () => void;
  onSubmitQuery: (text: string) => void;
  onStopVoice: () => void;
  onClearRoute: () => void;
}

export const AssistantPanel: React.FC<AssistantPanelProps> = ({
  language,
  liveMode,
  awaitingFirstGesture,
  onToggleLiveMode,
  subtitleText,
  isThinking,
  errorMsg,
  onClearError,
  isListening,
  interimTranscript,
  sttError,
  ttsError,
  isSpeaking,
  isTtsLoading,
  routeData,
  vehicleMode,
  locationsById,
  onToggleMic,
  onSubmitQuery,
  onStopVoice,
  onClearRoute,
}) => {
  const [isTypingOpen, setIsTypingOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isEnglish = language === 'en-US';

  useEffect(() => {
    if (isTypingOpen) {
      inputRef.current?.focus();
    }
  }, [isTypingOpen]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inputText.trim();
    if (!cleaned) return;
    setInputText('');
    setIsTypingOpen(false);
    onSubmitQuery(cleaned);
  };

  // Resolve primary destination name for the compact routing card
  const destinationName = React.useMemo(() => {
    if (!routeData) return '';
    const destStops = routeData.stopIds.filter((id) => !isVirtualOriginId(id));
    const targetId = destStops[destStops.length - 1] ?? routeData.stopIds[routeData.stopIds.length - 1];
    const lm = targetId ? locationsById[targetId] : undefined;
    if (!lm) return '';
    return isEnglish && lm.nameEn ? lm.nameEn.split(' (')[0] : lm.shortName || lm.name;
  }, [routeData, locationsById, isEnglish]);

  const isLiveListeningActive =
    isListening ||
    (liveMode && !isThinking && !isSpeaking && !isTtsLoading && !awaitingFirstGesture && !sttError);

  const statusLine = isThinking
    ? isEnglish
      ? 'Finding route...'
      : 'Đang tìm đường...'
    : isSpeaking || isTtsLoading
      ? isEnglish
        ? 'Narrating destination...'
        : 'Đang thuyết minh...'
      : isLiveListeningActive
        ? interimTranscript ||
          (isEnglish ? 'Listening — say a destination...' : 'Đang nghe — hãy nói điểm muốn đến...')
        : liveMode && awaitingFirstGesture
          ? isEnglish
            ? 'Tap anywhere once to activate mic'
            : 'Chạm bất kỳ đâu để bật micro Live'
          : liveMode
            ? isEnglish
              ? 'Live ON · Speak any place'
              : 'Live đang bật · Hỏi điểm bất kỳ'
            : isEnglish
              ? 'Live OFF · Tap mic or type'
              : 'Live đang tắt';

  const durationText = routeData
    ? formatDuration(
        vehicleMode === 'car' ? routeData.durationMinCar : routeData.durationMinMotorbike,
        isEnglish
      )
    : '';

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex flex-col items-center gap-2 px-3">
      {/* 1. Compact Active Route Card (Distance / Duration + QR Google Maps) — ONLY when routing */}
      {routeData && (
        <div className="pointer-events-auto flex w-full max-w-xl items-center justify-between gap-2.5 rounded-2xl border border-amber-300/25 bg-[#0e121a]/88 px-3.5 py-2 shadow-xl backdrop-blur-xl">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Navigation className="h-4 w-4 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              {destinationName && (
                <p className="truncate text-xs font-semibold text-[#f8f3ea]">{destinationName}</p>
              )}
              <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                <span className="font-bold text-amber-300">{routeData.distanceKm} km</span>
                <span className="text-white/30" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#d8d0c3]">{durationText}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onClearRoute}
              title={isEnglish ? 'Clear route' : 'Đóng chỉ đường'}
              aria-label={isEnglish ? 'Clear route' : 'Đóng chỉ đường'}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/5 text-[#cfc6b8] transition hover:bg-white/12 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Ultra-Compact Floating Bottom Live Mode Bar */}
      <div className="pointer-events-auto w-full max-w-xl rounded-2xl border border-white/15 bg-[#0e121a]/90 px-3 py-2.5 shadow-2xl backdrop-blur-xl">
        {(errorMsg || ttsError || sttError) && (
          <div
            role="alert"
            className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-red-400/35 bg-red-950/75 px-2.5 py-1.5 text-[11px] leading-snug text-red-100"
          >
            <div className="flex min-w-0 items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              <span className="break-words">{errorMsg || ttsError || sttError}</span>
            </div>
            {onClearError && (
              <button
                type="button"
                onClick={onClearError}
                aria-label={isEnglish ? 'Dismiss error' : 'Đóng lỗi'}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-red-200 hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          {/* Primary Live Voice State / Mic Button */}
          <button
            type="button"
            onClick={isSpeaking || isTtsLoading ? onStopVoice : onToggleMic}
            aria-label={
              isSpeaking || isTtsLoading
                ? isEnglish
                  ? 'Interrupt and speak next destination'
                  : 'Ngắt lời và nói điểm mới'
                : isListening
                  ? isEnglish
                    ? 'Stop listening'
                    : 'Tắt micro'
                  : isEnglish
                    ? 'Start listening'
                    : 'Bật micro'
            }
            className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
              isLiveListeningActive
                ? 'bg-emerald-500 text-white shadow-[0_0_16px_rgba(16,185,129,0.58)]'
                : isSpeaking || isTtsLoading
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-400/50 hover:bg-amber-500/30'
                  : 'bg-amber-500 text-[#0c0f14] hover:bg-amber-400'
            }`}
          >
            {isLiveListeningActive && (
              <span className="pointer-events-none absolute -inset-1 rounded-full border border-emerald-400/75 animate-ping" />
            )}
            {isThinking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isSpeaking || isTtsLoading ? (
              <VolumeX className="h-4 w-4" />
            ) : isLiveListeningActive ? (
              <Mic className="h-4 w-4" />
            ) : (
              <MicOff className="h-4 w-4" />
            )}
          </button>

          {/* Voice Status + Short AI Subtitle */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {(isLiveListeningActive || isSpeaking || isTtsLoading) && (
                <div className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                  {[0, 120, 240, 90].map((delay, idx) => (
                    <span
                      key={idx}
                      style={{animationDelay: `${delay}ms`}}
                      className={`animate-voice-bar inline-block w-0.5 rounded-full ${
                        isLiveListeningActive ? 'h-2.5 bg-emerald-400' : 'h-2.5 bg-amber-400'
                      }`}
                    />
                  ))}
                </div>
              )}
              <p
                className={`truncate text-[11px] font-medium ${
                  isLiveListeningActive ? 'text-emerald-300' : 'text-amber-300/95'
                }`}
              >
                {statusLine}
              </p>
            </div>

            {subtitleText && (
              <p className="mt-0.5 line-clamp-3 text-xs leading-snug text-[#f5efe6]">
                {subtitleText}
              </p>
            )}
          </div>

          {/* Discreet Optional Keyboard Toggle + Live ON/OFF Switch */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsTypingOpen((prev) => !prev)}
              title={isEnglish ? 'Type a question' : 'Gõ câu hỏi'}
              aria-label={isEnglish ? 'Type a question' : 'Gõ câu hỏi'}
              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                isTypingOpen
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                  : 'border-white/12 bg-white/5 text-[#cfc6b8] hover:text-white'
              }`}
            >
              {isTypingOpen ? <X className="h-4 w-4" /> : <Keyboard className="h-4 w-4" />}
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={liveMode}
              onClick={onToggleLiveMode}
              className={`inline-flex h-9 items-center justify-center rounded-xl px-3 text-xs font-semibold transition active:scale-95 whitespace-nowrap ${
                liveMode
                  ? 'bg-amber-500 text-[#0c0f14] hover:bg-amber-400'
                  : 'border border-white/15 bg-white/8 text-[#e5ddd0] hover:border-amber-400/40 hover:text-amber-200'
              }`}
            >
              {liveMode
                ? isEnglish
                  ? 'Live ON'
                  : 'Tắt Live'
                : isEnglish
                  ? 'Live OFF'
                  : 'Bật Live'}
            </button>
          </div>
        </div>

        {/* Optional Inline Text Input — Hidden by default for 100% Voice-First minimalism */}
        {isTypingOpen && (
          <form
            onSubmit={handleFormSubmit}
            className="mt-2 flex items-center gap-1.5 border-t border-white/10 pt-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                isEnglish
                  ? 'Type a destination in Dong Van...'
                  : 'Nhập tên địa điểm muốn đi...'
              }
              className="h-9 flex-1 rounded-xl border border-white/12 bg-[#141925] px-3 text-xs text-[#f5efe6] placeholder-[#8b8477] focus:border-amber-400/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              aria-label={isEnglish ? 'Send' : 'Gửi'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-[#0c0f14] transition hover:bg-amber-400 disabled:bg-white/10 disabled:text-white/30"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
