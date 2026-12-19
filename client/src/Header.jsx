import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ROOMS, useOperator } from './operatorStore';
import { useWardStatus } from './wardStatus';
import { useTheme } from './design/ui.jsx';

const THEMED = ['home', 'replay', 'about', 'dashboard'];

const I = (d) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const icons = {
  home: I(<><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /></>),
  dashboard: I(<><rect x="3.5" y="3.5" width="7" height="8" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="5" rx="1.5" /><rect x="13.5" y="11.5" width="7" height="9" rx="1.5" /><rect x="3.5" y="14.5" width="7" height="6" rx="1.5" /></>),
  risk: I(<><path d="M3 17l5-6 4 3 5-8 4 5" /><path d="M3 21h18" /></>),
  icu: I(<><rect x="4" y="3.5" width="16" height="17" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></>),
  ventilation: I(<><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3" /><path d="M8 15h8" /></>),
  monitor: I(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M7 10h2l1.5-3 2.5 6 1.5-3H17M9 20h6M12 16v4" /></>),
  bell: I(<><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 21a2 2 0 0 0 4 0" /></>),
  chevron: <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>,
  sun: I(<><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></>),
  moon: I(<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />),
  menu: I(<path d="M4 7h16M4 12h16M4 17h16" />),
  close: I(<path d="M6 6l12 12M18 6 6 18" />),
};
const navItems = [
  ['home', 'Home', '/', icons.home],
  ['replay', 'Replay', '/#replay', icons.risk],
  ['dashboard', 'Ward console', '/#dashboard', icons.dashboard],
  ['risk', 'Model B', '/#risk', icons.risk],
  ['icu', 'ICU data', '/#icu', icons.icu],
  ['ventilation', 'Bench demo', '/#ventilation', icons.ventilation],
  ['monitor', 'Bedside monitor', '/#monitor', icons.monitor],
  ['about', 'Model card', '/#about', icons.icu],
];
const levelLabel = { green: 'Stable', amber: 'Watch', red: 'High risk' };

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t); }, []);
  return now;
}

/** Closes a popover on outside click or Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, ref };
}

function BedSwitcher({ beds, activeRoom, onPick }) {
  const { open, setOpen, ref } = usePopover();
  const current = beds.find((b) => b.id === activeRoom.id);
  return (
    <div className="hdr-pop" ref={ref}>
      <button type="button" className="hdr-chip" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`hdr-dot hdr-dot-${current?.level ?? 'idle'}`} aria-hidden="true" />
        <span className="hdr-chip-text"><small>Bed</small><strong>{activeRoom.id}</strong></span>
        {icons.chevron}
      </button>
      {open && (
        <div className="hdr-menu hdr-menu-bed" role="listbox" aria-label="Select bed">
          {beds.map((b) => (
            <button type="button" role="option" aria-selected={b.id === activeRoom.id} key={b.id} className="hdr-item"
              onClick={() => { onPick(b.id); setOpen(false); }}>
              <span className={`hdr-dot hdr-dot-${b.level}`} aria-hidden="true" />
              <span className="hdr-item-main"><strong>{b.id}</strong><small>{b.label.split('·')[1]?.trim()}</small></span>
              <span className={`hdr-score hdr-score-${b.level}`}>{b.score.toFixed(1)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AlarmBell({ beds, onOpenBed }) {
  const { open, setOpen, ref } = usePopover();
  const active = beds.filter((b) => b.level !== 'green').sort((a, b) => b.score - a.score);
  const red = beds.filter((b) => b.level === 'red').length;
  const count = active.length;
  return (
    <div className="hdr-pop" ref={ref}>
      <button type="button" className={`hdr-icon-btn ${red ? 'hdr-bell-ring' : ''}`} aria-label={`Alarms: ${count} active`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {icons.bell}
        {count > 0 && <span className={`hdr-badge ${red ? 'hdr-badge-red' : 'hdr-badge-amber'}`}>{count}</span>}
      </button>
      {open && (
        <div className="hdr-menu hdr-menu-alarm">
          <div className="hdr-menu-head"><strong>Active alarms</strong><span>{count ? `${count} of ${beds.length} beds` : 'All clear'}</span></div>
          {count === 0 && <p className="hdr-empty">No beds are above the watch threshold.</p>}
          {active.map((b) => (
            <button type="button" key={b.id} className="hdr-item" onClick={() => { onOpenBed(b.id); setOpen(false); }}>
              <span className={`hdr-dot hdr-dot-${b.level}`} aria-hidden="true" />
              <span className="hdr-item-main"><strong>{b.id}</strong><small>{levelLabel[b.level]} · open in dashboard</small></span>
              <span className={`hdr-score hdr-score-${b.level}`}>{b.score.toFixed(1)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu({ session, activeRoom, signOut }) {
  const { open, setOpen, ref } = usePopover();
  const op = session.operator;
  const initials = op.name.replace(/^(RT|RN|Dr\.?)\s+/i, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="hdr-pop" ref={ref}>
      <button type="button" className="hdr-user" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="hdr-avatar" aria-hidden="true">{initials}</span>
        <span className="hdr-user-text"><strong>{op.name}</strong><small>{op.role}</small></span>
        {icons.chevron}
      </button>
      {open && (
        <div className="hdr-menu hdr-menu-user" role="menu">
          <div className="hdr-profile">
            <span className="hdr-avatar hdr-avatar-lg" aria-hidden="true">{initials}</span>
            <div><strong>{op.name}</strong><small>{op.role}</small></div>
          </div>
          <dl className="hdr-meta">
            <div><dt>Shift</dt><dd>{op.shift}</dd></div>
            <div><dt>Assigned bed</dt><dd>{activeRoom.label}</dd></div>
            <div><dt>Signed in</dt><dd>{new Date(session.signedInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</dd></div>
          </dl>
          <button type="button" role="menuitem" className="hdr-signout" onClick={() => { setOpen(false); signOut(); }}>Switch operator / handover</button>
        </div>
      )}
    </div>
  );
}

export default function Header({ view }) {
  const { session, activeRoom, signOut, switchRoom } = useOperator();
  const beds = useWardStatus();
  const now = useClock();
  const [theme, toggleTheme] = useTheme('dark');
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef(null);
  const [ink, setInk] = useState({ x: 0, w: 0, on: false });

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => { setMobileOpen(false); }, [view]);

  // Slide the active-tab indicator under the current link.
  useLayoutEffect(() => {
    const place = () => {
      const el = navRef.current?.querySelector('[aria-current="page"]');
      if (!el) return setInk((s) => ({ ...s, on: false }));
      setInk({ x: el.offsetLeft, w: el.offsetWidth, on: true });
    };
    place();
    window.addEventListener('resize', place);
    document.fonts?.ready.then(place);
    return () => window.removeEventListener('resize', place);
  }, [view, mobileOpen]);

  const red = beds.filter((b) => b.level === 'red').length;
  const amber = beds.filter((b) => b.level === 'amber').length;
  const openBed = (id) => { switchRoom(id); window.location.hash = 'dashboard'; };
  const status = red ? { tone: 'red', text: `${red} high-risk alarm${red > 1 ? 's' : ''}` } : amber ? { tone: 'amber', text: `${amber} bed${amber > 1 ? 's' : ''} on watch` } : { tone: 'green', text: 'All beds stable' };

  return (
    <header className={`hdr ${scrolled ? 'hdr-scrolled' : ''}`}>
      <div className="hdr-util">
        <div className="hdr-wrap">
          <span className="hdr-util-item"><span className="hdr-live" aria-hidden="true" />Simulated replay · demo data</span>
          <span className={`hdr-util-item hdr-status hdr-status-${status.tone}`}><span className="hdr-dot" aria-hidden="true" />{status.text}</span>
          <span className="hdr-util-spacer" />
          <span className="hdr-util-item hdr-muted">Research prototype · not a medical device</span>
          <time className="hdr-util-item hdr-clock" dateTime={now.toISOString()}>
            {now.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })} · {now.toLocaleTimeString([], { hour12: false })}
          </time>
        </div>
      </div>

      <div className="hdr-main">
        <div className="hdr-wrap">
          <a className="hdr-brand" href="/" aria-label="VYRA home">
            <span className="hdr-logo"><img src="/vyra-mark.png" alt="" /></span>
            <span className="hdr-brand-text"><strong>VYRA</strong><small>Ventilator Risk Alert-System</small></span>
          </a>

          <nav className={`hdr-nav ${mobileOpen ? 'hdr-nav-open' : ''}`} aria-label="Workspace" ref={navRef}>
            {navItems.map(([id, label, href, icon]) => (
              <a key={id} href={href} title={label} aria-current={view === id ? 'page' : undefined}>
                {icon}<span>{label}</span>
                {id === 'dashboard' && red > 0 && <i className="hdr-nav-dot" aria-label={`${red} high-risk alarms`} />}
              </a>
            ))}
            <span className="hdr-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w, opacity: ink.on ? 1 : 0 }} aria-hidden="true" />
          </nav>

          <div className="hdr-right">
            {THEMED.includes(view) && (
              <button type="button" className="hdr-theme" onClick={toggleTheme} aria-pressed={theme === 'light'} title="Switch colour theme">
                {theme === 'dark' ? icons.sun : icons.moon}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
            )}
            {session && (
              <>
                <BedSwitcher beds={beds} activeRoom={activeRoom} onPick={switchRoom} />
                <AlarmBell beds={beds} onOpenBed={openBed} />
                <span className="hdr-sep" aria-hidden="true" />
                <UserMenu session={session} activeRoom={activeRoom} signOut={signOut} />
              </>
            )}
            <button type="button" className="hdr-icon-btn hdr-burger" aria-label="Menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}>
              {mobileOpen ? icons.close : icons.menu}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
