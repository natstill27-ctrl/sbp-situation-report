import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Top-level fallback UI so unexpected runtime/render errors never leave a blank white page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="error-boundary-shell">
          <div className="error-boundary-card">
            <h1 className="error-boundary-title">
              ขออภัย เกิดข้อผิดพลาดในการแสดงผลหน้าจอ
            </h1>
            <p className="error-boundary-text">
              ข้อมูลที่บันทึกไว้ในเครื่องยังคงปลอดภัย กรุณากดปุ่มด้านล่างเพื่อโหลดหน้าเว็บใหม่อีกครั้ง
            </p>
            <button
              type="button"
              className="error-boundary-btn"
              onClick={() => window.location.reload()}
            >
              โหลดหน้าเว็บใหม่
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
