import { Component, type ErrorInfo, type ReactNode } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";

type Props = { children: ReactNode };
type State = { failed: boolean };

/** Prevents an unexpected render error from exposing a blank or technical page. */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State { return { failed: true }; }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Keep diagnostics out of the user interface. The server-side audit pipeline
    // remains the source of truth for operational investigation.
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="login-screen simple"><section className="state error" role="alert"><span className="empty-icon danger" aria-hidden="true"><ShieldAlert /></span><h1>تعذر عرض الصفحة</h1><p>حدث خلل غير متوقع. لم تُعرض بيانات بديلة، ويمكنك إعادة المحاولة بأمان.</p><button type="button" className="btn btn-primary" onClick={() => window.location.reload()}><RefreshCw size={16} aria-hidden="true" />إعادة تحميل الصفحة</button></section></main>;
  }
}
