import React, {useEffect, useMemo, useState} from 'react';
import QRCode from 'qrcode';
import {QrCode, Smartphone} from 'lucide-react';
import {isVirtualOriginId} from '../data/locations';
import {buildGoogleMapsDirectionsUrl} from '../utils/routeUtils';
import type {DongVanLocation, RouteData} from '../types';

interface KioskQrCardProps {
  routeData: RouteData | null;
  locationsById: Record<string, DongVanLocation>;
  isEnglish: boolean;
  onExpandQr?: () => void;
}

export const KioskQrCard: React.FC<KioskQrCardProps> = ({
  routeData,
  locationsById,
  isEnglish,
  onExpandQr,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const mapsUrl = useMemo(() => {
    if (!routeData || !routeData.stopIds.length) return '';
    return buildGoogleMapsDirectionsUrl(routeData.stopIds, locationsById);
  }, [routeData, locationsById]);

  const destinationLabel = useMemo(() => {
    if (!routeData) return '';
    const nonOrigin = routeData.stopIds.filter((id) => !isVirtualOriginId(id));
    const targetId = nonOrigin[nonOrigin.length - 1] ?? routeData.stopIds[routeData.stopIds.length - 1];
    const lm = targetId ? locationsById[targetId] : undefined;
    if (!lm) return '';
    return isEnglish && lm.nameEn ? lm.nameEn.split(' (')[0] : lm.shortName || lm.name;
  }, [routeData, locationsById, isEnglish]);

  useEffect(() => {
    if (!mapsUrl) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(mapsUrl, {
      width: 240,
      margin: 1,
      color: {
        dark: '#0b0e14',
        light: '#ffffff',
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
  }, [mapsUrl]);

  if (!routeData || !mapsUrl) return null;

  return (
    <button
      type="button"
      onClick={onExpandQr}
      title={
        isEnglish
          ? 'Tap to enlarge Google Maps QR code'
          : 'Chạm để phóng to mã QR chỉ đường Google Maps'
      }
      aria-label={
        isEnglish
          ? `Google Maps QR directions to ${destinationLabel}`
          : `Mã QR chỉ đường Google Maps đến ${destinationLabel}`
      }
      className="fixed right-3 top-16 z-20 flex w-[148px] flex-col items-center rounded-2xl border border-amber-300/40 bg-[#0e121a]/92 p-2.5 text-center shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-xl transition hover:border-amber-300/70 active:scale-[0.98] sm:w-[168px] sm:p-3"
    >
      {destinationLabel && (
        <p className="mb-1.5 w-full truncate text-[11px] font-semibold text-amber-300">
          {destinationLabel}
        </p>
      )}

      <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-white p-1.5 shadow-inner">
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt={
              isEnglish
                ? 'Scan QR for Google Maps directions'
                : 'Quét mã dẫn đường về điện thoại'
            }
            className="h-full w-full object-contain"
          />
        ) : (
          <QrCode className="h-10 w-10 text-slate-400" />
        )}
      </div>

      <div className="mt-2 flex items-start justify-center gap-1 text-[10px] font-medium leading-tight text-[#f5efe6] sm:text-[11px]">
        <Smartphone className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
        <span>
          {isEnglish ? 'Scan for phone directions' : 'Quét mã dẫn đường về điện thoại'}
        </span>
      </div>
    </button>
  );
};
