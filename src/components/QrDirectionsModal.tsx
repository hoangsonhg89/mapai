import React, {useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {ExternalLink, MapPin, Navigation, QrCode, X} from 'lucide-react';
import type {DongVanLocation, RouteData} from '../types';
import {FALLBACK_ORIGIN_ID} from '../data/locations';
import {buildGoogleMapsDirectionsUrl, formatDuration} from '../utils/routeUtils';

interface QrDirectionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  routeData: RouteData | null;
  focusedLandmarkId: string | null;
  locationsById: Record<string, DongVanLocation>;
  isEnglish: boolean;
}

export const QrDirectionsModal: React.FC<QrDirectionsModalProps> = ({
  isOpen,
  onClose,
  routeData,
  focusedLandmarkId,
  locationsById,
  isEnglish,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const stopIds = routeData?.stopIds?.length
    ? routeData.stopIds
    : focusedLandmarkId
      ? [focusedLandmarkId]
      : [FALLBACK_ORIGIN_ID];

  const mapsUrl = buildGoogleMapsDirectionsUrl(stopIds, locationsById);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    QRCode.toDataURL(mapsUrl, {
      width: 280,
      margin: 2,
      color: {
        dark: '#0c0f14',
        light: '#f8f4ec',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [isOpen, mapsUrl]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={isEnglish ? 'Google Maps QR Code' : 'Mã QR chỉ đường Google Maps'}
    >
      <div className="relative w-full max-w-md rounded-2xl border border-amber-200/15 bg-[#121620] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-amber-400">
              {isEnglish ? 'Transfer to your phone' : 'Mang lộ trình theo điện thoại'}
            </p>
            <h3 className="mt-1 font-display text-xl font-semibold text-[#f5efe6]">
              {isEnglish ? 'Google Maps Directions QR' : 'Mã QR Chỉ đường Google Maps'}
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

        {/* QR Code Card */}
        <div className="mt-5 flex flex-col items-center rounded-2xl border border-amber-200/10 bg-[#0c0f14] p-5">
          {qrDataUrl ? (
            <div className="rounded-xl bg-[#f8f4ec] p-3 shadow-lg">
              <img
                src={qrDataUrl}
                alt={
                  isEnglish
                    ? 'QR code for Google Maps directions'
                    : 'Mã QR dẫn tới chỉ đường Google Maps'
                }
                className="h-52 w-52 object-contain"
              />
            </div>
          ) : (
            <div className="flex h-52 w-52 items-center justify-center rounded-xl bg-white/5 text-amber-300">
              <QrCode className="h-12 w-12 opacity-60" />
            </div>
          )}

          <p className="mt-4 text-center text-xs leading-relaxed text-[#b9b0a2]">
            {isEnglish
              ? 'Open your phone camera and scan to launch turn-by-turn navigation directly in Google Maps.'
              : 'Mở camera điện thoại hoặc Zalo quét mã để mở ngay tuyến đường đèo này trên Google Maps.'}
          </p>
        </div>

        {/* Route summary */}
        <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#dfd6c7]">
            <Navigation className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            {stopIds.map((id, idx) => {
              const lm = locationsById[id];
              if (!lm) return null;
              return (
                <React.Fragment key={id}>
                  <span className="font-medium">
                    {isEnglish && lm.nameEn ? lm.nameEn : lm.name}
                  </span>
                  {idx < stopIds.length - 1 && (
                    <span className="text-amber-400/80" aria-hidden="true">
                      →
                    </span>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {routeData && (
            <div className="flex items-center gap-3 font-mono text-xs text-[#b9b0a2] tabular-nums">
              <span>{routeData.distanceKm} km</span>
              <span aria-hidden="true">·</span>
              <span>
                {isEnglish ? 'Car' : 'Ô tô'} {formatDuration(routeData.durationMinCar, isEnglish)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isEnglish ? 'Motorbike' : 'Xe máy'}{' '}
                {formatDuration(routeData.durationMinMotorbike, isEnglish)}
              </span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center gap-3">
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0c0f14] transition hover:bg-amber-400"
          >
            <MapPin className="h-4 w-4" />
            <span>{isEnglish ? 'Open Google Maps' : 'Mở Google Maps'}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2.5 text-sm font-medium text-[#e5ddd0] transition hover:bg-white/5"
          >
            {isEnglish ? 'Close' : 'Đóng'}
          </button>
        </div>
      </div>
    </div>
  );
};
