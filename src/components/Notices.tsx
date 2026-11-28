// Host for important notices (see notify.ts). A round "i" rises from below the screen to the bottom centre, then grows in
// place into a card with the title, the message and a "Got it" button. It never blocks the app: no dimming, no focus
// trap, clicks outside the card reach the app. It only takes focus when the person was last using the keyboard.
// Esc closes it while it has focus; the next notice follows.
// Reduced motion: the badge and card simply fade.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { dismissNotice, notify, type Notice } from './notify';
import { productionChecks } from '../lib/specs';

type Phase = 'rise' | 'open' | 'close';

export default function Notices() {
  const first = useStore((s) => s.notices[0]);
  const [phase, setPhase] = useState<Phase>('rise');
  const [shown, setShown] = useState<Notice | undefined>(first);
  // the factory needs an answer (eg the wash sequence for leather with cotton or denim): say so as soon as it applies
  const project = useStore((s) => s.project);
  useEffect(() => {
    const c = productionChecks(project.pieces, project.edits).find((x) => !x.resolved && x.level === 'confirm');
    const key = `${project.id}:${c?.id}`;
    if (c && !told.current.has(key)) { told.current.add(key); notify({ id: `check-${c.id}`, title: c.title, body: 'The factory needs an answer before it can make this. Open the Tech pack tab, Production checks, and choose one. It prints in the tech pack.', tone: 'warn', action: { label: 'Open Tech pack', run: () => useStore.getState().setWorkspace('techpack') } }); }
  }, [project.id, project.pieces, project.edits]);
  const told = useRef(new Set<string>());
  const ok = useRef<HTMLButtonElement>(null);
  const kbd = useRef(false);
  useEffect(() => {
    const k = () => { kbd.current = true; }, m = () => { kbd.current = false; };
    window.addEventListener('keydown', k, true); window.addEventListener('pointerdown', m, true);
    return () => { window.removeEventListener('keydown', k, true); window.removeEventListener('pointerdown', m, true); };
  }, []);
  const from = useRef<HTMLElement | null>(null);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // a new notice starts its rise; remember where focus was so it can go back
  useEffect(() => {
    if (first && first !== shown) { setShown(first); setPhase('rise'); }
    if (!first && shown) setShown(undefined);
  }, [first, shown]);
  useEffect(() => {
    if (!shown) return;
    setPhase('rise');
    const t = window.setTimeout(() => setPhase('open'), reduced ? 30 : 520);
    return () => window.clearTimeout(t);
  }, [shown, reduced]);
  // focus moves to the card only for keyboard users, and is given back when it closes
  useEffect(() => {
    if (phase !== 'open' || !kbd.current) return;
    from.current = document.activeElement as HTMLElement | null;
    ok.current?.focus({ preventScroll: true });
  }, [phase]);

  const close = () => {
    if (!shown) return;
    const id = shown.id;
    setPhase('close');
    window.setTimeout(() => {
      dismissNotice(id);
      if (from.current && document.activeElement === ok.current) from.current.focus?.();
      from.current = null;
    }, reduced ? 30 : 180);
  };

  // Esc closes the card only while focus is in it, so it never takes the key from the app
  const onCardKey = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };

  if (!shown) return null;
  const tone = shown.tone ?? 'info';
  const open = phase === 'open';
  return (
    <div className="notice-layer" data-phase={phase} data-tone={tone}>
      <div className="notice-card material" role="alert" aria-labelledby="notice-title" aria-describedby="notice-body" data-open={open || undefined} onKeyDown={onCardKey}>
        <span className="notice-badge" aria-hidden="true">{tone === 'info' ? 'i' : '!'}</span>
        <div className="notice-content" aria-hidden={!open}><div className="notice-inner">
          <h2 id="notice-title">{shown.title}</h2>
          <p id="notice-body">{shown.body}</p>
          <div className="notice-actions">
            {shown.action && <button className="btn" tabIndex={open ? 0 : -1} onClick={() => { const a = shown.action!; close(); a.run(); }}>{shown.action.label}</button>}
            <button ref={ok} className="btn primary" tabIndex={open ? 0 : -1} onClick={close}>{shown.ok ?? 'Got it'}</button>
          </div>
        </div></div>
      </div>
    </div>
  );
}
