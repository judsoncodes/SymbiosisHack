import { createContext, useContext, useEffect, useState } from 'react';

const STORAGE_KEY = 'vyra_operator_session_v1';

export const PRESET_OPERATORS = [
  { id: 'rt-arjun', name: 'RT Arjun Nair', role: 'Respiratory Therapist', shift: 'Day Shift · ICU' },
  { id: 'dr-priya', name: 'Dr. Priya Sharma', role: 'ICU Intensivist', shift: 'On-Call Lead' },
  { id: 'rn-meera', name: 'RN Meera Das', role: 'Bedside Nurse', shift: 'Ward A · Vent' },
];

export const ROOMS = [
  { id: 'ICU-01', label: 'ICU-01 · Bed A', caseIndex: 0, patientTag: 'Case #116' },
  { id: 'ICU-02', label: 'ICU-02 · Bed B', caseIndex: 1, patientTag: 'Case #2' },
  { id: 'ICU-03', label: 'ICU-03 · Bed C', caseIndex: 2, patientTag: 'Case #3' },
  { id: 'OR-02', label: 'OR-02 · Recovery', caseIndex: 3, patientTag: 'Case #4' },
];

const OperatorContext = createContext(null);

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.operator?.name && parsed?.roomId) return parsed;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function OperatorProvider({ children }) {
  const [session, setSession] = useState(loadSession);
  const [notifPermission, setNotifPermission] = useState(() => (
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  ));

  useEffect(() => {
    try {
      if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, [session]);

  const signIn = (operator, roomId) => {
    setSession({
      operator,
      roomId: roomId || ROOMS[0].id,
      signedInAt: new Date().toISOString(),
    });
  };

  const switchRoom = (roomId) => {
    setSession((prev) => (prev ? { ...prev, roomId } : prev));
  };

  const signOut = () => {
    setSession(null);
  };

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') return 'unsupported';
    const result = await Notification.requestPermission();
    setNotifPermission(result);
    return result;
  };

  const notifyOperator = (title, body) => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      new Notification(title, {
        body,
        icon: '/vyra-logo.png',
        tag: 'vyra-ventilator-alert',
        renotify: true,
      });
    } catch {
      // ignore notification errors on restricted contexts
    }
  };

  const activeRoom = ROOMS.find((r) => r.id === session?.roomId) || ROOMS[0];

  return (
    <OperatorContext.Provider
      value={{
        session,
        activeRoom,
        notifPermission,
        signIn,
        switchRoom,
        signOut,
        requestNotifications,
        notifyOperator,
      }}
    >
      {children}
    </OperatorContext.Provider>
  );
}

export function useOperator() {
  return useContext(OperatorContext);
}

export function LoginGate() {
  const { signIn } = useOperator();
  const [selectedPreset, setSelectedPreset] = useState(PRESET_OPERATORS[0].id);
  const [customName, setCustomName] = useState('');
  const [customRole, setCustomRole] = useState('Respiratory Therapist');
  const [roomId, setRoomId] = useState(ROOMS[0].id);

  function handleSubmit(event) {
    event.preventDefault();
    const preset = PRESET_OPERATORS.find((p) => p.id === selectedPreset);
    const operator = customName.trim()
      ? { id: `op-${Date.now()}`, name: customName.trim(), role: customRole, shift: 'Assigned Bedside' }
      : preset;
    signIn(operator, roomId);
  }

  return (
    <div className="login-backdrop">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-brand">
          <img src="/vyra-logo.png" alt="VYRA logo" className="login-logo" />
          <div>
            <h1>VYRA</h1>
            <p>Ventilator Yield &amp; Risk Alert-System</p>
          </div>
        </div>

        <div className="login-section">
          <label className="login-label">1. Select Operator on Duty</label>
          <div className="preset-grid">
            {PRESET_OPERATORS.map((op) => (
              <button
                type="button"
                key={op.id}
                className={`preset-tile ${selectedPreset === op.id && !customName.trim() ? 'preset-active' : ''}`}
                onClick={() => { setSelectedPreset(op.id); setCustomName(''); }}
              >
                <strong>{op.name}</strong>
                <span>{op.role}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="login-row">
          <label className="login-field">
            <span>Or enter custom operator name</span>
            <input
              type="text"
              placeholder="e.g. Dr. Kavya Rao"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
            />
          </label>
          <label className="login-field">
            <span>Role</span>
            <select value={customRole} onChange={(e) => setCustomRole(e.target.value)} disabled={!customName.trim()}>
              <option>Respiratory Therapist</option>
              <option>ICU Intensivist</option>
              <option>Bedside Nurse</option>
            </select>
          </label>
        </div>

        <div className="login-section">
          <label className="login-label" htmlFor="room-select">2. Assign Primary Room / Ventilator Bed</label>
          <div className="room-grid" id="room-select">
            {ROOMS.map((room) => (
              <button
                type="button"
                key={room.id}
                className={`room-tile ${roomId === room.id ? 'room-active' : ''}`}
                onClick={() => setRoomId(room.id)}
              >
                <strong>{room.id}</strong>
                <span>{room.label.split('·')[1]?.trim()}</span>
              </button>
            ))}
          </div>
        </div>

        <button type="submit" className="login-submit">
          Open workspace →
        </button>
      </form>
    </div>
  );
}
