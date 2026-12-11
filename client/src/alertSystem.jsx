import { useCallback, useEffect, useRef, useState } from 'react';
import { useOperator } from './operatorStore';

/**
 * Web Audio API clinical buzzer / chime synthesizer.
 * Requires zero external audio assets and unlocks cleanly on first user interaction.
 */
class ClinicalBuzzer {
  constructor() {
    this.ctx = null;
  }

  unlock() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq, startOffset, duration, volume = 0.16, type = 'triangle') {
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Urgent triple-pulse clinical buzzer for critical/red alerts. */
  buzzCritical() {
    this.playTone(880, 0, 0.13, 0.18, 'sawtooth');
    this.playTone(1046.5, 0.16, 0.13, 0.18, 'sawtooth');
    this.playTone(880, 0.34, 0.18, 0.2, 'sawtooth');
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([220, 90, 220]);
    }
  }

  /** Attention double-chime for amber/watch-closely alerts. */
  chimeWarning() {
    this.playTone(587.33, 0, 0.14, 0.14, 'triangle');
    this.playTone(783.99, 0.17, 0.2, 0.15, 'triangle');
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(140);
    }
  }
}

export const buzzer = new ClinicalBuzzer();

/**
 * Manage audio and browser alerts for the simulations.
 */
export function useAlertEngine(level, alertKey, contextLabel = '') {
  const operatorCtx = useOperator();
  const roomId = operatorCtx?.activeRoom?.id;
  const operatorName = operatorCtx?.session?.operator?.name || 'Viewer';
  const [muted, setMuted] = useState(false);
  const [silencedKey, setSilencedKey] = useState(null);
  const [lastTriggered, setLastTriggered] = useState(null);
  const [auditLog, setAuditLog] = useState([]);
  const prevLevelRef = useRef(level);

  const isCritical = level === 'red';
  const isWarning = level === 'amber';
  const isActive = isCritical || isWarning;
  const isSilenced = isActive && silencedKey === alertKey;

  useEffect(() => {
    const unlock = () => buzzer.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (!isActive) setSilencedKey(null);
  }, [isActive]);

  useEffect(() => {
    const prev = prevLevelRef.current;
    prevLevelRef.current = level;
    if (level === 'red' && prev !== 'red') {
      if (!muted && !isSilenced) {
        buzzer.buzzCritical();
        setLastTriggered(Date.now());
      }
      operatorCtx?.notifyOperator(
        `VYRA DEMO ALERT · ${roomId || 'Demo room'}`,
        contextLabel || 'Simulated alert'
      );
      setAuditLog((prevLog) => [
        {
          id: `${Date.now()}-red`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          level: 'CRITICAL',
          room: roomId || 'ICU-01',
          operator: operatorName,
          action: 'Alert triggered',
        },
        ...prevLog.slice(0, 5),
      ]);
    } else if (level === 'amber' && prev !== 'amber' && prev !== 'red') {
      if (!muted && !isSilenced) {
        buzzer.chimeWarning();
        setLastTriggered(Date.now());
      }
      operatorCtx?.notifyOperator(
        `VYRA DEMO NOTICE · ${roomId || 'Demo room'}`,
        contextLabel || 'Simulated notice'
      );
    }
  }, [level, muted, isSilenced, contextLabel, operatorCtx, roomId, operatorName]);

  // Repeat buzzer every 4.5s while critical & unacknowledged
  useEffect(() => {
    if (!isCritical || muted || isSilenced) return undefined;
    const timer = window.setInterval(() => {
      buzzer.buzzCritical();
      setLastTriggered(Date.now());
    }, 4500);
    return () => window.clearInterval(timer);
  }, [isCritical, muted, isSilenced]);

  const acknowledge = useCallback(() => {
    setSilencedKey(alertKey);
    setAuditLog((prevLog) => [
      {
        id: `${Date.now()}-ack`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        level: 'ACK',
        room: roomId || 'ICU-01',
        operator: operatorName,
        action: 'Acknowledged & silenced',
      },
      ...prevLog.slice(0, 5),
    ]);
  }, [alertKey, roomId, operatorName]);

  const testBuzz = useCallback(() => {
    buzzer.unlock();
    buzzer.buzzCritical();
    setLastTriggered(Date.now());
    operatorCtx?.notifyOperator(
      `VYRA DEMO TEST ALERT · ${roomId || 'Demo room'}`,
      'Demo buzzer and browser alert check'
    );
  }, [operatorCtx, roomId]);

  return {
    muted,
    setMuted,
    isActive,
    isCritical,
    isWarning,
    isSilenced,
    auditLog,
    acknowledge,
    testBuzz,
    lastTriggered,
  };
}

/**
 * Simulated alert banner and local notification controls.
 */
export function AlertBanner({ title, detail, engine }) {
  const operatorCtx = useOperator();
  const { muted, setMuted, isActive, isCritical, isSilenced, acknowledge, testBuzz } = engine;
  const operatorName = operatorCtx?.session?.operator?.name;
  const roomId = operatorCtx?.activeRoom?.id;
  const notifPermission = operatorCtx?.notifPermission;

  if (!isActive) {
    return (
      <div className="alert-toolbar alert-toolbar-calm" role="status">
        <div className="alert-toolbar-left">
          <span className="beacon-dot beacon-green" aria-hidden="true" />
          <span className="alert-toolbar-label">
            Demo alerts · <strong>{roomId || 'Demo room'}</strong>
          </span>
        </div>
        <div className="alert-toolbar-actions">
          {notifPermission === 'default' && (
            <button type="button" className="pill-btn" onClick={() => operatorCtx.requestNotifications()}>
              Enable browser alerts
            </button>
          )}
          <button type="button" className="pill-btn" onClick={testBuzz} title="Play a test buzzer chime">
            🔔 Test buzzer
          </button>
          <button
            type="button"
            className={`pill-btn ${muted ? 'pill-btn-muted' : 'pill-btn-active'}`}
            onClick={() => setMuted(!muted)}
            aria-pressed={muted}
          >
            {muted ? '🔇 Muted' : '🔊 Sound ON'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`alert-banner ${isCritical ? 'alert-banner-red' : 'alert-banner-amber'} ${isSilenced ? 'alert-banner-silenced' : ''}`}
      role="alert"
      aria-live="assertive"
    >
      <div className="alert-banner-content">
        <span className={`beacon-dot ${isCritical ? 'beacon-red' : 'beacon-amber'} ${!isSilenced ? 'beacon-pulsing' : ''}`} aria-hidden="true" />
        <div className="alert-banner-text">
          <strong>{title}</strong>
          <span>{detail}</span>
        </div>
      </div>
      <div className="alert-toolbar-actions">
        {!isSilenced ? (
          <button type="button" className="pill-btn pill-btn-ack" onClick={acknowledge}>
            ✓ Acknowledge &amp; silence
          </button>
        ) : (
          <span className="pill-tag-silenced">Acknowledged by {operatorName || 'viewer'}</span>
        )}
        <button type="button" className="pill-btn" onClick={testBuzz} title="Replay alert sound">
          🔔 Buzz
        </button>
        <button
          type="button"
          className={`pill-btn ${muted ? 'pill-btn-muted' : 'pill-btn-active'}`}
          onClick={() => setMuted(!muted)}
          aria-pressed={muted}
        >
          {muted ? '🔇 Muted' : '🔊 Sound ON'}
        </button>
      </div>
    </div>
  );
}
