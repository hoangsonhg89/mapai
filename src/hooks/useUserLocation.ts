import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {loadKioskOrigin, saveKioskOrigin} from '../data/locations';
import type {GpsStatus, KioskOriginConfig, UserPosition} from '../types';

export function useUserLocation() {
  const [kioskOrigin, setKioskOriginState] = useState<KioskOriginConfig | null>(loadKioskOrigin);
  const [gpsPosition, setGpsPosition] = useState<UserPosition | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return 'unsupported';
    }
    return 'idle';
  });
  const [gpsError, setGpsError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);

  const stopWatching = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const handleSuccess = useCallback((pos: GeolocationPosition) => {
    const lat = Number(pos.coords.latitude.toFixed(6));
    const lng = Number(pos.coords.longitude.toFixed(6));
    const accuracyM = Number.isFinite(pos.coords.accuracy)
      ? Math.round(pos.coords.accuracy)
      : undefined;
    setGpsPosition((prev) => {
      if (prev && prev.source === 'gps' && prev.lat === lat && prev.lng === lng) {
        return prev;
      }
      return {lat, lng, source: 'gps', accuracyM};
    });
    setGpsStatus('granted');
    setGpsError(null);
  }, []);

  const handleError = useCallback((err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) {
      setGpsStatus('denied');
      setGpsError('denied');
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      setGpsStatus('denied');
      setGpsError('unavailable');
    } else {
      setGpsStatus((prev) => (prev === 'granted' ? 'granted' : 'denied'));
      setGpsError('timeout');
    }
  }, []);

  // Auto-request browser Geolocation on mount (and watch live position changes)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unsupported');
      return;
    }

    setGpsStatus('locating');
    navigator.geolocation.getCurrentPosition(handleSuccess, handleError, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 15000,
    });

    watchIdRef.current = navigator.geolocation.watchPosition(handleSuccess, handleError, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 10000,
    });

    return () => {
      stopWatching();
    };
  }, [handleSuccess, handleError, stopWatching]);

  const requestLocateNow = useCallback((): Promise<UserPosition | null> => {
    // If Kiosk Fixed Origin is active, return it immediately
    if (kioskOrigin?.enabled) {
      return Promise.resolve({
        lat: kioskOrigin.lat,
        lng: kioskOrigin.lng,
        source: 'kiosk',
      });
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unsupported');
      return Promise.resolve(null);
    }

    setGpsStatus('locating');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const next: UserPosition = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            source: 'gps',
            accuracyM: Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : undefined,
          };
          setGpsPosition(next);
          setGpsStatus('granted');
          setGpsError(null);
          resolve(next);
        },
        (err) => {
          handleError(err);
          resolve(gpsPosition);
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 5000,
        }
      );
    });
  }, [kioskOrigin, gpsPosition, handleError]);

  const updateKioskOrigin = useCallback((config: KioskOriginConfig | null) => {
    setKioskOriginState(config);
    saveKioskOrigin(config);
  }, []);

  const toggleKioskOriginEnabled = useCallback((enabled: boolean) => {
    setKioskOriginState((prev) => {
      const next: KioskOriginConfig = prev
        ? {...prev, enabled}
        : {
            enabled,
            lat: 23.2768,
            lng: 105.3627,
          };
      saveKioskOrigin(next);
      return next;
    });
  }, []);

  // Effective active standing position: Kiosk fixed mode takes priority over live GPS (stable ref)
  const activePosition = useMemo<UserPosition | null>(() => {
    if (kioskOrigin?.enabled) {
      return {lat: kioskOrigin.lat, lng: kioskOrigin.lng, source: 'kiosk'};
    }
    return gpsPosition;
  }, [kioskOrigin?.enabled, kioskOrigin?.lat, kioskOrigin?.lng, gpsPosition]);

  return {
    activePosition,
    gpsPosition,
    gpsStatus,
    gpsError,
    kioskOrigin,
    requestLocateNow,
    updateKioskOrigin,
    toggleKioskOriginEnabled,
  };
}
