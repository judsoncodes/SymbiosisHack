import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import './tokens.css';
import './components.css';

const cx = (...parts) => parts.filter(Boolean).join(' ');

export function Button({ variant = 'secondary', size = 'md', loading = false, className, children, ...rest }) {
  return (
    <button type="button" aria-busy={loading || undefined}
      className={cx('vy-btn', `vy-btn-${variant}`, size !== 'md' && `vy-btn-${size}`, className)} {...rest}>
      {children}
    </button>
  );
}

/** Same look as Button, rendered as a link. */
export function ButtonLink({ variant = 'secondary', size = 'md', className, children, ...rest }) {
  return <a className={cx('vy-btn', `vy-btn-${variant}`, size !== 'md' && `vy-btn-${size}`, className)} {...rest}>{children}</a>;
}

export function Input({ label, hint, error, id, className, ...rest }) {
  const auto = useId();
  const fieldId = id ?? auto;
  const note = error || hint;
  return (
    <div className="vy-field">
      {label && <label className="vy-label" htmlFor={fieldId}>{label}</label>}
      <input id={fieldId} className={cx('vy-input', className)} aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${fieldId}-note` : undefined} {...rest} />
      {note && <span id={`${fieldId}-note`} className={cx('vy-hint', error && 'vy-hint-error')}>{note}</span>}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  const refs = useRef([]);
  const onKey = (event, index) => {
    const enabled = tabs.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0);
    const at = enabled.indexOf(index);
    let target;
    if (event.key === 'ArrowRight') target = enabled[(at + 1) % enabled.length];
    else if (event.key === 'ArrowLeft') target = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (event.key === 'Home') target = enabled[0];
    else if (event.key === 'End') target = enabled.at(-1);
    else return;
    event.preventDefault();
    onChange(tabs[target].id);
    refs.current[target]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="vy-tabs">
      {tabs.map((tab, i) => (
        <button key={tab.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`tab-${tab.id}`}
          aria-selected={value === tab.id} tabIndex={value === tab.id ? 0 : -1} disabled={tab.disabled}
          className="vy-tab" onClick={() => onChange(tab.id)} onKeyDown={(e) => onKey(e, i)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={cx('vy-badge', tone !== 'neutral' && `vy-badge-${tone}`)}>{children}</span>;
}

const riskShape = {
  green: <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5" /></svg>,
  amber: <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .8 11.4 10.6H.6z" /></svg>,
  red: <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .4 11.6 6 6 11.6.4 6z" /></svg>,
};
export const riskLabel = { green: 'Stable', amber: 'Watch', red: 'High risk' };
const aliases = { stable: 'green', watch: 'amber', high: 'red' };

/** level: green | amber | red (or stable | watch | high). Shape differs per level so colour is never the only cue. */
export function RiskChip({ level = 'green', label, className }) {
  const key = aliases[level] ?? level;
  return <span className={cx('vy-risk', `vy-risk-${key}`, className)}>{riskShape[key]}{label ?? riskLabel[key]}</span>;
}

export function Tooltip({ text, children, open }) {
  const id = useId();
  return (
    <span className={cx('vy-tip', open && 'is-open')}>
      <span aria-describedby={id} style={{ display: 'inline-flex' }}>{children}</span>
      <span role="tooltip" id={id} className="vy-tip-body">{text}</span>
    </span>
  );
}

export function Modal({ open, onClose, title, children, footer }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="vy vy-modal" aria-labelledby={titleId} onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="vy-modal-head"><h2 id={titleId}>{title}</h2></div>
      <div className="vy-modal-body">{children}</div>
      {footer && <div className="vy-modal-foot">{footer}</div>}
    </dialog>
  );
}

const ToastContext = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const dismiss = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback((toast) => {
    const id = crypto.randomUUID();
    setItems((list) => [...list.slice(-3), { id, tone: 'info', ...toast }]);
    window.setTimeout(() => dismiss(id), toast.duration ?? 6000);
    return id;
  }, [dismiss]);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="vy vy-toasts" role="region" aria-label="Notifications" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`vy-toast vy-toast-${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}>
            <span aria-hidden="true" />
            <div><strong>{t.title}</strong>{t.body && <p>{t.body}</p>}</div>
            <button type="button" className="vy-toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)}>×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext) ?? (() => {});

export function Skeleton({ width = '100%', height = 14, style }) {
  return <span className="vy-skel" aria-hidden="true" style={{ width, height, ...style }} />;
}

const emptyIcon = <svg viewBox="0 0 36 36" aria-hidden="true"><path d="M3 18h6l3-8 5 16 4-12 2 4h10" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const errorIcon = <svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 4 33 31H3z" strokeLinejoin="round" /><path d="M18 14v8M18 26v.5" strokeLinecap="round" /></svg>;

export function EmptyState({ title, children, action }) {
  return <div className="vy-state">{emptyIcon}<h3>{title}</h3><p>{children}</p>{action}</div>;
}
export function ErrorState({ title, children, action }) {
  return <div className="vy-state vy-state-error" role="alert">{errorIcon}<h3>{title}</h3><p>{children}</p>{action}</div>;
}

/** Persisted light/dark theme, kept in sync across every component that calls it (header toggle + page scope). */
export function useTheme(initial = 'dark') {
  const [theme, setTheme] = useState(() => localStorage.getItem('vyra-theme') ?? initial);
  useEffect(() => {
    const sync = () => setTheme(localStorage.getItem('vyra-theme') ?? initial);
    window.addEventListener('vyra-theme', sync);
    return () => window.removeEventListener('vyra-theme', sync);
  }, [initial]);
  const toggle = () => {
    const next = (localStorage.getItem('vyra-theme') ?? initial) === 'dark' ? 'light' : 'dark';
    localStorage.setItem('vyra-theme', next);
    window.dispatchEvent(new Event('vyra-theme'));
  };
  return [theme, toggle];
}
