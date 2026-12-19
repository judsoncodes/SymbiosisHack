import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Badge, Button, EmptyState, ErrorState, Input, Modal, RiskChip, Skeleton, Tabs, ToastProvider, Tooltip, useToast,
} from './ui.jsx';

const Row = ({ label, children }) => (
  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 24, alignItems: 'center', padding: '16px 0', borderBottom: '1px solid var(--vy-line)' }}>
    <span className="vy-eyebrow">{label}</span>
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>{children}</div>
  </div>
);

function Demo() {
  const [tab, setTab] = useState('signals');
  const [modal, setModal] = useState(false);
  const toast = useToast();
  return (
    <>
      <Row label="Button">
        <Button variant="primary">Launch demo</Button>
        <Button variant="primary" className="is-hover">Hover</Button>
        <Button variant="primary" className="is-focus">Focus</Button>
        <Button variant="primary" disabled>Disabled</Button>
        <Button variant="primary" loading>Loading</Button>
      </Row>
      <Row label="Variants">
        <Button variant="signal">Escalate</Button>
        <Button>Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button size="sm">Small</Button>
        <Button size="lg" variant="primary">Large</Button>
      </Row>
      <Row label="Input">
        <div style={{ width: 240 }}><Input label="Operator" placeholder="Dr. Rao" /></div>
        <div style={{ width: 240 }}><Input label="Hover" placeholder="Hover" className="is-hover" /></div>
        <div style={{ width: 240 }}><Input label="Focus" placeholder="Focus" className="is-focus" /></div>
        <div style={{ width: 240 }}><Input label="Threshold" defaultValue="abc" error="Enter a number between 0 and 100." /></div>
        <div style={{ width: 240 }}><Input label="Disabled" placeholder="Locked" disabled hint="Set by administrator" /></div>
      </Row>
      <Row label="Tabs">
        <div style={{ width: '100%' }}>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'signals', label: 'Signals' }, { id: 'model', label: 'Model' }, { id: 'alerts', label: 'Early alert' }, { id: 'off', label: 'Disabled', disabled: true }]} />
          <p style={{ color: 'var(--vy-text-2)', fontSize: 'var(--vy-fs-sm)' }}>Selected: <b>{tab}</b>. Arrow keys, Home and End move between tabs.</p>
        </div>
      </Row>
      <Row label="Risk chip">
        <RiskChip level="green" /><RiskChip level="amber" /><RiskChip level="red" />
        <span style={{ color: 'var(--vy-text-3)', fontSize: 'var(--vy-fs-xs)' }}>Circle, triangle, diamond: shape repeats the colour.</span>
      </Row>
      <Row label="Badge">
        <Badge>Research</Badge><Badge tone="info">VitalDB</Badge><Badge tone="solid">v0.1</Badge>
      </Row>
      <Row label="Tooltip">
        <Tooltip text="Rapid shallow breathing index: breaths per minute divided by tidal volume in litres."><Button size="sm">RSBI</Button></Tooltip>
        <Tooltip open text="Forced open for the guide. Appears on hover and keyboard focus."><Button size="sm">Always open</Button></Tooltip>
      </Row>
      <Row label="Modal">
        <Button onClick={() => setModal(true)}>Open modal</Button>
        <Modal open={modal} onClose={() => setModal(false)} title="Acknowledge all alarms?"
          footer={<><Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button><Button variant="primary" onClick={() => setModal(false)}>Acknowledge</Button></>}>
          This records your name and the time against every open alarm on the ward. Esc or a click outside closes it.
        </Modal>
      </Row>
      <Row label="Toast">
        <Button size="sm" onClick={() => toast({ tone: 'info', title: 'Replay started', body: 'Case 116 at 20× speed.' })}>Info</Button>
        <Button size="sm" onClick={() => toast({ tone: 'success', title: 'Alarm acknowledged' })}>Success</Button>
        <Button size="sm" onClick={() => toast({ tone: 'warning', title: 'ICU-02 on watch', body: 'EtCO₂ rising.' })}>Warning</Button>
        <Button size="sm" onClick={() => toast({ tone: 'error', title: 'Receiver unreachable', body: 'Retrying in 5 s.' })}>Error</Button>
      </Row>
      <Row label="Skeleton">
        <div style={{ display: 'grid', gap: 10, width: 320 }}>
          <Skeleton width="40%" height={12} /><Skeleton height={44} /><Skeleton width="80%" /><Skeleton width="60%" />
        </div>
      </Row>
      <Row label="Empty state"><div style={{ width: '100%' }}><EmptyState title="No alarms in this replay" action={<Button size="sm">Restart replay</Button>}>Nothing has crossed the watch threshold yet. Alarms appear here the moment one does.</EmptyState></div></Row>
      <Row label="Error state"><div style={{ width: '100%' }}><ErrorState title="Could not reach the bench receiver" action={<Button size="sm" variant="primary">Try again</Button>}>Check that the bench receiver is enabled. The ward dashboard keeps working from recorded cases.</ErrorState></div></Row>
    </>
  );
}

export function mount(el) {
  createRoot(el).render(<ToastProvider><div className="vy"><Demo /></div></ToastProvider>);
}
