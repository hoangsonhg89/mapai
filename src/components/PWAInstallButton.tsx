import React, {useState} from 'react';
import {Download, Share, WifiOff, X} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  isEnglish: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({isEnglish}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{isEnglish ? 'Install App' : 'Cài ứng dụng'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-200/15 bg-[#121620]/85 px-3 py-2 text-xs font-medium text-[#f5efe6] transition hover:border-amber-400/35 whitespace-nowrap shrink-0"
        >
          <Share className="h-3.5 w-3.5 text-amber-400" />
          <span>{isEnglish ? 'Add to Home' : 'Cài trên iPhone'}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-amber-200/15 bg-[#121620] p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-4">
                <h3 className="font-display text-lg font-semibold text-[#f5efe6]">
                  {isEnglish ? 'Install on iPhone / iPad' : 'Cài đặt trên iPhone / iPad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-[#b9b0a2] hover:bg-white/5 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[#cfc6b8]">
                {isEnglish ? (
                  <>
                    1. Tap the <strong className="text-amber-300">Share</strong> icon in Safari.
                    <br />
                    2. Scroll down and tap{' '}
                    <strong className="text-amber-300">Add to Home Screen</strong>.
                  </>
                ) : (
                  <>
                    1. Chạm biểu tượng <strong className="text-amber-300">Chia sẻ (Share)</strong> ở
                    thanh dưới Safari.
                    <br />
                    2. Kéo xuống và chọn{' '}
                    <strong className="text-amber-300">Thêm vào Màn hình chính</strong>.
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0c0f14] transition hover:bg-amber-400"
              >
                {isEnglish ? 'Got it' : 'Đã hiểu'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{isEnglish: boolean}> = ({isEnglish}) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/40 bg-[#1a150b]/95 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-xl backdrop-blur-md"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      <span>
        {isEnglish
          ? 'Offline mode — using cached Dong Van data'
          : 'Đang ngoại tuyến — sử dụng dữ liệu Đồng Văn đã lưu'}
      </span>
    </div>
  );
};
