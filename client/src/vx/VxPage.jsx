import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '../design/tokens.css';
import '../design/components.css';
import './vx.css';
import { ToastProvider, useTheme } from '../design/ui.jsx';

/** Shared shell for redesigned pages: theme scope, theme toggle, persistent research-use notice. */
export default function VxPage({ children, bare = false }) {
  const [theme] = useTheme('dark');
  return (
    <ToastProvider>
      <div className="vy vx" data-theme={theme}>
        {children}
        {!bare && (
          <footer className="vx-foot" role="contentinfo">
            <span className="vy-badge">Research prototype</span>
            Not a medical device. Not for clinical use. Does not replace clinical judgement or certified alarms.
          </footer>
        )}
      </div>
    </ToastProvider>
  );
}
