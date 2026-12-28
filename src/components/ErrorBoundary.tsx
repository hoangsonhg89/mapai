import React from 'react';
import {AlertTriangle, RotateCcw, Trash2} from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Đã xảy ra lỗi không xác định khi hiển thị ứng dụng.',
      errorStack: error?.stack || '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[DongVanGuide ErrorBoundary]', error, info.componentStack);
  }

  handleRetry = () => {
    this.setState({hasError: false, errorMessage: '', errorStack: ''});
  };

  handleReloadPage = () => {
    window.location.reload();
  };

  handleResetCacheAndReload = () => {
    try {
      localStorage.removeItem('dongvan_kiosk_settings_v4');
      localStorage.removeItem('dongvan_kiosk_settings_v3');
      localStorage.removeItem('dongvan_firebase_sync_cache_v1');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-dvh w-screen items-center justify-center bg-[#0c0f14] p-4 text-[#f5efe6]">
        <div className="w-full max-w-md rounded-2xl border border-amber-400/30 bg-[#121722] p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-400">
                Đồng Văn Guide
              </p>
              <h1 className="mt-0.5 text-lg font-semibold text-[#f8f3ea]">
                Ứng dụng gặp sự cố hiển thị
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#b9b0a2]">
                Hệ thống đã chặn lỗi để tránh màn hình trắng. Bạn có thể bấm Thử lại hoặc tải lại
                trang ngay bên dưới.
              </p>
            </div>
          </div>

          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-400/30 bg-red-950/50 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-red-200 break-words"
          >
            {this.state.errorMessage}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-[#0c0f14] transition hover:bg-amber-400 active:scale-95"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Thử lại</span>
            </button>
            <button
              type="button"
              onClick={this.handleReloadPage}
              className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-[#f5efe6] transition hover:bg-white/10"
            >
              Tải lại trang
            </button>
          </div>

          <button
            type="button"
            onClick={this.handleResetCacheAndReload}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-[#9c9487] transition hover:text-amber-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Xóa bộ nhớ tạm cài đặt & tải lại</span>
          </button>
        </div>
      </div>
    );
  }
}
