import {useCallback, useEffect, useRef, useState} from 'react';
import type {AppLanguage, GeminiVoiceName} from '../types';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: {transcript: string};
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

export type TtsEngineUsed = 'gemini' | 'browser' | 'idle';

/**
 * Decode base64 audio returned by /api/tts into a browser-playable WAV Blob.
 * If the payload is already RIFF/WAVE, uses it directly; if raw PCM (24kHz, 16-bit, mono),
 * prepends a standard 44-byte RIFF/WAVE header so <audio> plays crystal-clear sound.
 */
function createPlayableWavBlob(
  base64Audio: string,
  rawMimeType?: string,
  sampleRateHint = 24000
): Blob {
  const binary = atob(base64Audio);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  const isAlreadyWav =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45; // E

  if (isAlreadyWav) {
    return new Blob([bytes], {type: 'audio/wav'});
  }

  const rateMatch = String(rawMimeType || '').match(/rate=(\d+)/i);
  const parsedRate = rateMatch ? Number(rateMatch[1]) : sampleRateHint;
  const sampleRate =
    Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000 ? parsedRate : 24000;

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = bytes.byteLength;

  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  new Uint8Array(wavBuffer, 44).set(bytes);
  return new Blob([wavBuffer], {type: 'audio/wav'});
}

/**
 * Split narration into crisp sentence chunks for pipelined streaming TTS
 * without breaking decimal numbers like "0.5 km" or "1.2 km".
 */
function splitIntoSpeechChunks(rawText: string): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  // Keep short 2-sentence replies (<= 180 chars) as 1 single TTS request to halve API quota usage
  if (cleaned.length <= 180) return [cleaned];

  // Split after sentence-ending punctuation (. ! ?) ONLY when followed by whitespace (not inside "0.5")
  const rawParts = cleaned
    .split(/(?<=[.!?…])\s+(?=[A-ZÀ-Ỹ0-9"“])/u)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawParts.length <= 1) return [cleaned];

  // Merge very short trailing fragments (< 14 chars) so prosody stays natural
  const chunks: string[] = [];
  for (const part of rawParts) {
    if (chunks.length > 0 && part.length < 14) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${part}`;
    } else {
      chunks.push(part);
    }
  }
  return chunks;
}

/**
 * Play a subtle, pleasant 65ms acoustic "tít" chime when voice command is locked in,
 * giving Kiosk guests instant feedback with zero latency.
 */
function playMicAckBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.055);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Ignore autoplay-locked audio context
  }
}

function pickBestFemaleVoice(
  voices: SpeechSynthesisVoice[],
  lang: AppLanguage
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;

  const langPrefix = lang.slice(0, 2).toLowerCase();
  const isVi = langPrefix === 'vi';

  const candidates = voices.filter((v) => {
    const vLang = (v.lang || '').toLowerCase();
    const vName = (v.name || '').toLowerCase();
    if (isVi) {
      return (
        vLang.startsWith('vi') ||
        vName.includes('vietnam') ||
        vName.includes('tiếng việt') ||
        vName.includes('tieng viet') ||
        vName.includes('hoaimy')
      );
    }
    return vLang.startsWith('en');
  });

  if (!candidates.length) {
    return (
      voices.find((v) => (v.lang || '').toLowerCase() === lang.toLowerCase()) ||
      voices.find((v) => (v.lang || '').toLowerCase().startsWith(langPrefix)) ||
      null
    );
  }

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const name = (v.name || '').toLowerCase();
    const vLang = (v.lang || '').toLowerCase();
    let score = vLang === lang.toLowerCase() ? 35 : 15;

    if (isVi) {
      // Top priority: Microsoft HoaiMy Online (Natural) — authentic Northern Vietnamese (Hanoi) female voice
      if (name.includes('hoaimy') && name.includes('online') && name.includes('natural')) {
        score += 220;
      } else if (name.includes('hoaimy') && (name.includes('natural') || name.includes('online'))) {
        score += 180;
      } else if (name.includes('hoaimy') || name.includes('hoài my')) {
        score += 150;
      } else if (name.includes('google') && (name.includes('tiếng việt') || name.includes('vietnam'))) {
        score += 95;
      } else if (name.includes('linh') || name.includes('mai') || name.includes('lan') || name.includes('my')) {
        score += 80;
      } else if (name.includes('female') || name.includes('nữ') || name.includes('woman')) {
        score += 75;
      }

      if (name.includes('natural') || name.includes('neural')) score += 25;
      if (name.includes('online')) score += 15;

      // Deprioritize Vietnamese male or non-Northern voices
      if (
        name.includes('namminh') ||
        name.includes('nam minh') ||
        name.includes('male') ||
        name.includes('man') ||
        name.includes('south') ||
        name.includes('miền nam')
      ) {
        score -= 120;
      }
    } else {
      // Friendly natural English female voices
      if (
        name.includes('aria') ||
        name.includes('jenny') ||
        name.includes('samantha') ||
        name.includes('ava') ||
        name.includes('sara') ||
        name.includes('google us english')
      ) {
        score += 95;
      } else if (name.includes('female') || name.includes('woman')) {
        score += 70;
      }
      if (name.includes('natural') || name.includes('neural')) score += 20;
      if (
        name.includes('guy') ||
        name.includes('david') ||
        name.includes('mark') ||
        name.includes('daniel') ||
        name.includes('male')
      ) {
        score -= 80;
      }
    }

    return score;
  };

  let best = candidates[0];
  let bestScore = scoreVoice(best);
  for (let i = 1; i < candidates.length; i++) {
    const s = scoreVoice(candidates[i]);
    if (s > bestScore) {
      best = candidates[i];
      bestScore = s;
    }
  }
  return best;
}

export function useSpeechEngine(options: {
  speechLang: AppLanguage;
  voice: GeminiVoiceName;
  ultraFastVoice: boolean;
  liveMode: boolean;
  isBusy: boolean;
  onFinalTranscript: (transcript: string) => void;
  onDisableLiveMode?: () => void;
}) {
  const {
    speechLang,
    voice,
    ultraFastVoice,
    liveMode,
    isBusy,
    onFinalTranscript,
    onDisableLiveMode,
  } = options;

  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [sttError, setSttError] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isTtsLoading, setIsTtsLoading] = useState(false);
  const [ttsEngine, setTtsEngine] = useState<TtsEngineUsed>('idle');
  const [awaitingFirstGesture, setAwaitingFirstGesture] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const ttsSessionIdRef = useRef<number>(0);
  const browserTtsWatchdogRef = useRef<number | null>(null);
  const consecutiveSttErrorsRef = useRef<number>(0);
  const isListeningRef = useRef(false);
  const userGestureOccurredRef = useRef(false);
  const awaitingGestureRef = useRef(false);
  const cachedVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const ttsBlobCacheRef = useRef<Map<string, Blob>>(new Map());

  const liveModeRef = useRef(liveMode);
  liveModeRef.current = liveMode;
  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;
  const isSpeakingRef = useRef(isSpeaking);
  isSpeakingRef.current = isSpeaking;
  const isTtsLoadingRef = useRef(isTtsLoading);
  isTtsLoadingRef.current = isTtsLoading;
  const speechLangRef = useRef(speechLang);
  speechLangRef.current = speechLang;

  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;
  const onDisableLiveRef = useRef(onDisableLiveMode);
  onDisableLiveRef.current = onDisableLiveMode;

  const sttSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const clearBrowserTtsWatchdog = useCallback(() => {
    if (browserTtsWatchdogRef.current !== null) {
      window.clearInterval(browserTtsWatchdogRef.current);
      browserTtsWatchdogRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopListeningInternal = useCallback(
    (abort = false) => {
      clearTimers();
      if (recognitionRef.current) {
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          if (abort) rec.abort();
          else rec.stop();
        } catch {
          // ignore
        }
      }
      isListeningRef.current = false;
      setIsListening(false);
      setInterimTranscript('');
    },
    [clearTimers]
  );

  const stopSpeaking = useCallback(() => {
    // Bump session token so delayed onend/onerror callbacks from cancelled speech are ignored
    ttsSessionIdRef.current += 1;
    clearBrowserTtsWatchdog();
    if (speakAbortRef.current) {
      speakAbortRef.current.abort();
      speakAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.onplay = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    isTtsLoadingRef.current = false;
    setIsSpeaking(false);
    setIsTtsLoading(false);
    setTtsEngine('idle');
  }, [clearBrowserTtsWatchdog]);

  const startListening = useCallback(
    (allowInterruptSpeech = true) => {
      setSttError((prev) => (prev ? null : prev));
      if (allowInterruptSpeech) {
        stopSpeaking();
      }

      if (isListeningRef.current) return;

      const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Ctor) {
        setSttError(
          speechLangRef.current === 'en-US'
            ? 'Voice recognition is not supported on this browser. Please type below.'
            : 'Trình duyệt chưa hỗ trợ thu âm giọng nói. Quý khách vui lòng nhập câu hỏi bên dưới.'
        );
        onDisableLiveRef.current?.();
        return;
      }

      clearTimers();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }

      const recognition = new Ctor();
      recognition.lang = speechLangRef.current;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      let finalBuffer = '';
      let latestInterim = '';
      let committed = false;
      let fatalError = false;

      const commitTranscript = (raw: string) => {
        if (committed) return;
        const cleaned = raw.trim();
        if (cleaned.length < 2) return;
        committed = true;
        clearTimers();
        setInterimTranscript('');
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          try {
            recognition.stop();
          } catch {
            // ignore
          }
        }
        isListeningRef.current = false;
        setIsListening(false);
        playMicAckBeep();
        onFinalRef.current(cleaned);
      };

      recognition.onstart = () => {
        // Hard guard: never allow mic to stay open if AI started thinking or speaking during mic warm-up
        if (isBusyRef.current || isSpeakingRef.current || isTtsLoadingRef.current) {
          stopListeningInternal(true);
          return;
        }
        consecutiveSttErrorsRef.current = 0;
        isListeningRef.current = true;
        awaitingGestureRef.current = false;
        setAwaitingFirstGesture(false);
        setIsListening(true);
        setInterimTranscript('');
      };

      recognition.onresult = (event) => {
        if (isBusyRef.current || isSpeakingRef.current || isTtsLoadingRef.current) {
          stopListeningInternal(true);
          return;
        }

        let interim = '';
        let receivedFinal = false;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalBuffer += ' ' + chunk;
            receivedFinal = true;
          } else {
            interim += chunk;
          }
        }

        const combined = `${finalBuffer} ${interim}`.trim();
        latestInterim = combined;
        setInterimTranscript(combined);

        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }

        // Zero-delay commit: send immediately on isFinal without waiting extra silence!
        if (receivedFinal && finalBuffer.trim().length >= 2 && !interim.trim()) {
          commitTranscript(finalBuffer);
          return;
        }

        if (combined.length >= 2) {
          silenceTimerRef.current = window.setTimeout(() => {
            commitTranscript(combined);
          }, 550);
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          isListeningRef.current = false;
          setIsListening(false);
          // If browser blocked auto-start BEFORE any user interaction, wait quietly for first screen tap!
          if (!userGestureOccurredRef.current && liveModeRef.current) {
            fatalError = true;
            awaitingGestureRef.current = true;
            setAwaitingFirstGesture(true);
            return;
          }
          fatalError = true;
          setSttError(
            speechLangRef.current === 'en-US'
              ? 'Microphone access was denied. Please enable mic permission or type below.'
              : 'Chưa được cấp quyền Micro. Vui lòng bật quyền Micro hoặc gõ câu hỏi bên dưới.'
          );
          onDisableLiveRef.current?.();
        } else if (event.error === 'no-speech') {
          if (!liveModeRef.current) {
            isListeningRef.current = false;
            setIsListening(false);
            setSttError(
              speechLangRef.current === 'en-US'
                ? 'No speech detected. Tap the microphone and try again.'
                : 'Chưa nghe rõ giọng nói. Vui lòng chạm lại nút Micro hoặc bật Live Mode.'
            );
          }
        } else if (event.error !== 'aborted') {
          consecutiveSttErrorsRef.current += 1;
          if (!liveModeRef.current) {
            isListeningRef.current = false;
            setIsListening(false);
            setSttError(
              speechLangRef.current === 'en-US'
                ? 'Could not capture voice right now. Please type your question.'
                : 'Không thể thu âm lúc này. Quý khách có thể gõ câu hỏi trực tiếp.'
            );
          }
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        isListeningRef.current = false;
        setIsListening(false);
        clearTimers();

        if (!committed) {
          const buffered = (finalBuffer || latestInterim).trim();
          setInterimTranscript('');
          if (buffered.length >= 2 && !isBusyRef.current && !isSpeakingRef.current) {
            committed = true;
            onFinalRef.current(buffered);
            return;
          }
        }

        // Continuously keep listening whenever Live Mode is ON and AI is idle (including after long silence)
        if (
          !fatalError &&
          !awaitingGestureRef.current &&
          liveModeRef.current &&
          !isBusyRef.current &&
          !isSpeakingRef.current &&
          !isTtsLoadingRef.current
        ) {
          const retryDelayMs =
            consecutiveSttErrorsRef.current > 0
              ? Math.min(4000, 700 * consecutiveSttErrorsRef.current)
              : 300;
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (
              liveModeRef.current &&
              !awaitingGestureRef.current &&
              !isBusyRef.current &&
              !isSpeakingRef.current &&
              !isTtsLoadingRef.current &&
              !isListeningRef.current &&
              !recognitionRef.current
            ) {
              startListening(false);
            }
          }, retryDelayMs);
        }
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        isListeningRef.current = false;
        setIsListening(false);
        consecutiveSttErrorsRef.current += 1;
        if (!userGestureOccurredRef.current && liveModeRef.current) {
          awaitingGestureRef.current = true;
          setAwaitingFirstGesture(true);
        } else if (
          liveModeRef.current &&
          !isBusyRef.current &&
          !isSpeakingRef.current &&
          !isTtsLoadingRef.current
        ) {
          // Auto-retry if browser mic hardware was briefly releasing the previous session
          const retryMs = Math.min(3500, 450 * consecutiveSttErrorsRef.current);
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (
              liveModeRef.current &&
              !awaitingGestureRef.current &&
              !isBusyRef.current &&
              !isSpeakingRef.current &&
              !isTtsLoadingRef.current &&
              !isListeningRef.current &&
              !recognitionRef.current
            ) {
              startListening(false);
            }
          }, retryMs);
        }
      }
    },
    [clearTimers, stopListeningInternal, stopSpeaking]
  );

  // Deterministic 300ms mic resume helper called immediately when TTS finishes or errors
  const scheduleLiveMicResume = useCallback(
    (delayMs = 300) => {
      if (!liveModeRef.current || awaitingGestureRef.current) return;
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        if (
          liveModeRef.current &&
          !awaitingGestureRef.current &&
          !isBusyRef.current &&
          !isSpeakingRef.current &&
          !isTtsLoadingRef.current &&
          !isListeningRef.current &&
          !recognitionRef.current
        ) {
          startListening(false);
        }
      }, delayMs);
    },
    [startListening]
  );

  // Global first-interaction auto-unlock:
  // If browser blocked autoplay/mic on initial page load, the VERY FIRST click/tap/key anywhere
  // immediately unlocks Live Mode audio & listening without needing to tap the Mic icon!
  useEffect(() => {
    const handleFirstUserGesture = () => {
      userGestureOccurredRef.current = true;
      awaitingGestureRef.current = false;
      setAwaitingFirstGesture(false);

      // Unlock browser speech/audio context subtly on first gesture
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
      }

      if (
        liveModeRef.current &&
        !isListeningRef.current &&
        !recognitionRef.current &&
        !isBusyRef.current &&
        !isSpeakingRef.current &&
        !isTtsLoadingRef.current
      ) {
        startListening(false);
      }
    };

    window.addEventListener('pointerdown', handleFirstUserGesture, {capture: true, once: true});
    window.addEventListener('keydown', handleFirstUserGesture, {capture: true, once: true});

    return () => {
      window.removeEventListener('pointerdown', handleFirstUserGesture, {capture: true});
      window.removeEventListener('keydown', handleFirstUserGesture, {capture: true});
    };
  }, [startListening]);

  const speakWithBrowserFallback = useCallback(
    (text: string, lang: AppLanguage, sessionId: number, onAudioStart?: () => void) => {
      clearBrowserTtsWatchdog();
      let audioStartNotified = false;
      const notifyAudioStart = () => {
        if (audioStartNotified || ttsSessionIdRef.current !== sessionId) return;
        audioStartNotified = true;
        onAudioStart?.();
      };

      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        notifyAudioStart();
        if (ttsSessionIdRef.current === sessionId) {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          setTtsEngine('idle');
        }
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      // Natural, lively Northern Vietnamese (Hanoi) female cadence
      utterance.rate = 1.05;
      utterance.pitch = 1.02;

      const liveVoices = window.speechSynthesis.getVoices();
      if (liveVoices.length > 0) {
        cachedVoicesRef.current = liveVoices;
      }
      const availableVoices = liveVoices.length > 0 ? liveVoices : cachedVoicesRef.current;
      const matchedVoice = pickBestFemaleVoice(availableVoices, lang);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
        utterance.lang = matchedVoice.lang || lang;
      }

      const finishUtterance = () => {
        clearBrowserTtsWatchdog();
        if (ttsSessionIdRef.current !== sessionId) return;
        notifyAudioStart();
        isTtsLoadingRef.current = false;
        isSpeakingRef.current = false;
        setIsTtsLoading(false);
        setIsSpeaking(false);
        setTtsEngine('idle');
        consecutiveSttErrorsRef.current = 0;
        scheduleLiveMicResume(300);
      };

      utterance.onstart = () => {
        if (ttsSessionIdRef.current !== sessionId) return;
        if (isListeningRef.current || recognitionRef.current) {
          stopListeningInternal(true);
        }
        isSpeakingRef.current = true;
        setIsSpeaking(true);
        setTtsEngine('browser');
        notifyAudioStart();
      };
      utterance.onend = finishUtterance;
      utterance.onerror = finishUtterance;

      isSpeakingRef.current = true;
      setIsSpeaking(true);
      setTtsEngine('browser');
      window.speechSynthesis.speak(utterance);

      // Chrome/Edge watchdog: guarantee isSpeaking ALWAYS resets cleanly even if onend fails to fire
      const startedAt = Date.now();
      const maxDurationMs = Math.max(5500, Math.min(26000, text.length * 145));
      browserTtsWatchdogRef.current = window.setInterval(() => {
        if (ttsSessionIdRef.current !== sessionId) {
          clearBrowserTtsWatchdog();
          return;
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed > 600) {
          notifyAudioStart();
        }
        const synthActive =
          window.speechSynthesis.speaking || window.speechSynthesis.pending;
        if ((elapsed > 900 && !synthActive) || elapsed >= maxDurationMs) {
          if (elapsed >= maxDurationMs && synthActive) {
            window.speechSynthesis.cancel();
          }
          finishUtterance();
        }
      }, 400);
    },
    [clearBrowserTtsWatchdog, scheduleLiveMicResume, stopListeningInternal]
  );

  /**
   * Speak text aloud:
   * - Default (ultraFastVoice = false): STRICT Gemini AI TTS (/api/tts using gemini-2.5-flash-preview-tts,
   *   PCM 24kHz packaged into WAV for crystal-clear <audio> playback). On failure, surfaces the exact error
   *   on screen instead of silently switching to window.speechSynthesis.
   * - Optional (ultraFastVoice = true): browser speechSynthesis if explicitly chosen in Settings.
   */
  const speak = useCallback(
    async (text: string, lang: AppLanguage, speakOpts?: {onAudioStart?: () => void}) => {
      const onAudioStart = speakOpts?.onAudioStart;
      if (!text.trim()) {
        onAudioStart?.();
        return;
      }
      stopListeningInternal(true);
      stopSpeaking();
      setTtsError(null);
      const sessionId = ++ttsSessionIdRef.current;

      let audioStartNotified = false;
      const notifyAudioStart = () => {
        if (audioStartNotified || ttsSessionIdRef.current !== sessionId) return;
        audioStartNotified = true;
        onAudioStart?.();
      };

      if (ultraFastVoice) {
        speakWithBrowserFallback(text, lang, sessionId, notifyAudioStart);
        return;
      }

      const controller = new AbortController();
      speakAbortRef.current = controller;
      isTtsLoadingRef.current = true;
      setIsTtsLoading(true);

      const chunks = splitIntoSpeechChunks(text);
      const cache = ttsBlobCacheRef.current;
      const CLIENT_CACHE_MAX = 80;

      type ChunkFetchResult =
        | {kind: 'wav'; blob: Blob}
        | {kind: 'quota-fallback'; notice: string};

      const fetchChunkWavBlob = async (chunkText: string): Promise<ChunkFetchResult> => {
        const cacheKey = `${lang}|${voice}|${chunkText.toLowerCase()}`;
        const hit = cache.get(cacheKey);
        if (hit) {
          // Refresh LRU order for instant (<50ms) repeat playback
          cache.delete(cacheKey);
          cache.set(cacheKey, hit);
          return {kind: 'wav', blob: hit};
        }

        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({text: chunkText, language: lang, voice}),
          signal: controller.signal,
        });

        const data = (await res.json().catch(() => ({}))) as {
          audioBase64?: string;
          mimeType?: string;
          sampleRate?: number;
          fallbackToBrowser?: boolean;
          code?: string;
          notice?: string;
          error?: string;
        };

        if (data.fallbackToBrowser || res.status === 429 || data.code === 'RESOURCE_EXHAUSTED') {
          return {
            kind: 'quota-fallback',
            notice:
              data.notice ||
              data.error ||
              (lang === 'en-US'
                ? 'Gemini TTS daily free-tier quota reached. Using built-in female voice — select a billing-enabled key in Settings > Secrets for unlimited AI voice.'
                : 'Hạn mức miễn phí Gemini TTS trong ngày đã hết. Đang đọc bằng giọng nữ Hà Nội dự phòng — chọn API key trả phí trong Settings > Secrets để mở rộng hạn mức.'),
          };
        }

        if (!res.ok) {
          throw new Error(data.error || `Gemini TTS trả về lỗi HTTP ${res.status}.`);
        }

        if (!data.audioBase64) {
          throw new Error(data.error || 'Gemini TTS không trả về dữ liệu âm thanh.');
        }

        const wavBlob = createPlayableWavBlob(data.audioBase64, data.mimeType, data.sampleRate);
        if (cache.size >= CLIENT_CACHE_MAX) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey) cache.delete(oldestKey);
        }
        cache.set(cacheKey, wavBlob);
        return {kind: 'wav', blob: wavBlob};
      };

      const playBlobAndWait = (wavBlob: Blob): Promise<void> =>
        new Promise((resolve, reject) => {
          if (controller.signal.aborted || ttsSessionIdRef.current !== sessionId) {
            resolve();
            return;
          }

          if (audioUrlRef.current) {
            URL.revokeObjectURL(audioUrlRef.current);
            audioUrlRef.current = null;
          }
          const url = URL.createObjectURL(wavBlob);
          audioUrlRef.current = url;

          const audio = new Audio(url);
          audio.preload = 'auto';
          audioRef.current = audio;

          const cleanupChunk = () => {
            if (audioUrlRef.current === url) {
              URL.revokeObjectURL(url);
              audioUrlRef.current = null;
            }
            if (audioRef.current === audio) {
              audioRef.current = null;
            }
          };

          audio.onplay = () => {
            if (ttsSessionIdRef.current !== sessionId) return;
            if (isListeningRef.current || recognitionRef.current) {
              stopListeningInternal(true);
            }
            isTtsLoadingRef.current = false;
            isSpeakingRef.current = true;
            setIsTtsLoading(false);
            setIsSpeaking(true);
            setTtsEngine('gemini');
            // Voice-First sync: fire right as sentence 1 begins speaking
            notifyAudioStart();
          };

          audio.onended = () => {
            cleanupChunk();
            resolve();
          };

          audio.onerror = () => {
            cleanupChunk();
            reject(
              new Error(
                lang === 'en-US'
                  ? 'Browser could not decode Gemini TTS WAV audio.'
                  : 'Trình duyệt không thể giải mã tệp âm thanh WAV từ Gemini TTS.'
              )
            );
          };

          audio.play().catch((playErr) => {
            cleanupChunk();
            reject(playErr);
          });
        });

      try {
        // Sentence-Chunked Pipelined TTS:
        // Start fetching Sentence 1 immediately and prefetch Sentence 2 in parallel!
        const chunkPromises: Array<Promise<ChunkFetchResult> | null> = chunks.map(() => null);
        const ensureChunkFetch = (idx: number): Promise<ChunkFetchResult> => {
          if (!chunkPromises[idx]) {
            chunkPromises[idx] = fetchChunkWavBlob(chunks[idx]);
          }
          return chunkPromises[idx]!;
        };

        for (let i = 0; i < chunks.length; i += 1) {
          if (controller.signal.aborted || ttsSessionIdRef.current !== sessionId) return;

          const currentResultPromise = ensureChunkFetch(i);
          // Prefetch next sentence in the background while current sentence loads/plays!
          if (i + 1 < chunks.length) {
            void ensureChunkFetch(i + 1).catch(() => {});
          }

          const result = await currentResultPromise;
          if (controller.signal.aborted || ttsSessionIdRef.current !== sessionId) return;

          if (result.kind === 'quota-fallback') {
            controller.abort();
            isTtsLoadingRef.current = false;
            setIsTtsLoading(false);
            setTtsError(result.notice);
            const remainingText = chunks.slice(i).join(' ');
            speakWithBrowserFallback(remainingText, lang, sessionId, notifyAudioStart);
            return;
          }

          await playBlobAndWait(result.blob);
        }

        if (ttsSessionIdRef.current !== sessionId) return;
        isTtsLoadingRef.current = false;
        isSpeakingRef.current = false;
        setIsTtsLoading(false);
        setIsSpeaking(false);
        setTtsEngine('idle');
        consecutiveSttErrorsRef.current = 0;
        scheduleLiveMicResume(300);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || ttsSessionIdRef.current !== sessionId) {
          if (ttsSessionIdRef.current === sessionId) {
            isTtsLoadingRef.current = false;
            setIsTtsLoading(false);
          }
          return;
        }
        if (audioRef.current) {
          audioRef.current = null;
        }
        isTtsLoadingRef.current = false;
        isSpeakingRef.current = false;
        setIsTtsLoading(false);
        setIsSpeaking(false);
        setTtsEngine('idle');
        const errName = (err as Error)?.name || '';
        const errMsg =
          errName === 'NotAllowedError'
            ? lang === 'en-US'
              ? 'Browser blocked Gemini AI audio autoplay. Tap anywhere on the screen once to enable sound.'
              : 'Trình duyệt đang chặn tự động phát giọng AI Gemini. Hãy chạm nhẹ 1 lần vào màn hình để bật âm thanh.'
            : (err as Error)?.message ||
              (lang === 'en-US'
                ? 'Failed to play Gemini TTS audio.'
                : 'Không thể phát giọng đọc AI từ Gemini TTS.');
        setTtsError(errMsg);
        notifyAudioStart();
        consecutiveSttErrorsRef.current = 0;
        scheduleLiveMicResume(300);
      }
    },
    [
      stopListeningInternal,
      stopSpeaking,
      speakWithBrowserFallback,
      scheduleLiveMicResume,
      voice,
      ultraFastVoice,
    ]
  );

  // Hands-free Live Mode lifecycle controller:
  // Pause mic while AI is thinking/speaking, resume 300ms after speech ends, and keep alive on long silence!
  useEffect(() => {
    if (!liveMode) {
      awaitingGestureRef.current = false;
      setAwaitingFirstGesture(false);
      return;
    }

    if (isBusy || isSpeaking || isTtsLoading) {
      if (isListeningRef.current || recognitionRef.current) {
        stopListeningInternal(true);
      }
      return;
    }

    if (awaitingGestureRef.current) {
      return;
    }

    const tryResumeMic = () => {
      if (
        liveModeRef.current &&
        !awaitingGestureRef.current &&
        !isBusyRef.current &&
        !isSpeakingRef.current &&
        !isTtsLoadingRef.current &&
        !isListeningRef.current &&
        !recognitionRef.current
      ) {
        startListening(false);
      }
    };

    const timer = window.setTimeout(tryResumeMic, 300);
    // Keep-alive watchdog guarantees Live Mode mic NEVER stays stuck off after TTS finishes or silence timeout
    const keepAlive = window.setInterval(tryResumeMic, 1800);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(keepAlive);
    };
  }, [liveMode, isBusy, isSpeaking, isTtsLoading, speechLang, startListening, stopListeningInternal]);

  // Restart recognition smoothly when user switches VI / EN language while listening
  useEffect(() => {
    if (isListeningRef.current) {
      stopListeningInternal(true);
      const t = window.setTimeout(() => {
        if (liveModeRef.current && !awaitingGestureRef.current) {
          startListening(false);
        }
      }, 250);
      return () => window.clearTimeout(t);
    }
  }, [speechLang, stopListeningInternal, startListening]);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const refreshVoices = () => {
        const list = window.speechSynthesis.getVoices();
        if (list.length > 0) {
          cachedVoicesRef.current = list;
        }
      };
      refreshVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
        stopSpeaking();
        stopListeningInternal(true);
      };
    }
    return () => {
      stopSpeaking();
      stopListeningInternal(true);
    };
  }, [stopSpeaking, stopListeningInternal]);

  const clearSttError = useCallback(() => setSttError(null), []);
  const clearTtsError = useCallback(() => setTtsError(null), []);

  const startListeningPublic = useCallback(() => {
    consecutiveSttErrorsRef.current = 0;
    userGestureOccurredRef.current = true;
    awaitingGestureRef.current = false;
    setAwaitingFirstGesture(false);
    startListening(true);
  }, [startListening]);

  const stopListeningPublic = useCallback(() => {
    stopListeningInternal(false);
  }, [stopListeningInternal]);

  return {
    sttSupported,
    isListening,
    awaitingFirstGesture,
    interimTranscript,
    sttError,
    clearSttError,
    ttsError,
    clearTtsError,
    isSpeaking,
    isTtsLoading,
    ttsEngine,
    startListening: startListeningPublic,
    stopListening: stopListeningPublic,
    speak,
    stopSpeaking,
  };
}
