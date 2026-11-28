// Production checks in the UI: one card per check (what, why it matters, the choices as full width options, where it
// applies), the summary under the tech pack note, and the hook the workspace bar uses for its attention ring.
import { useMemo } from 'react';
import { useStore, usePick } from '../store';
import { productionChecks, openChecks, type ProductionCheck } from '../lib/specs';
import Icon from './Icon';

export function useChecks() {
  const project = useStore((s) => s.project);
  const checks = useMemo(() => productionChecks(project.pieces, project.edits), [project.pieces, project.edits]);
  return { checks, open: openChecks(checks) };
}

/** Choices stacked, each with its full label and what it means. Never truncated. */
export function CheckCard({ c }: { c: ProductionCheck }) {
  const { setWashSequence, setCheckChoice } = usePick('setWashSequence', 'setCheckChoice');
  const pick = (id: string) => (c.id === 'leather-wash' ? setWashSequence(id as never) : setCheckChoice(c.id, id));
  const state = c.resolved ? 'done' : c.level === 'confirm' ? 'open' : 'advice';
  return (
    <article className={`prod-check ${state}`} aria-labelledby={`pc-${c.id}`}>
      <header>
        <span className="pc-state" aria-hidden="true"><Icon name={c.resolved ? 'check' : 'info'} size={16} /></span>
        <h4 id={`pc-${c.id}`}>{c.title}</h4>
        <span className="pc-tag">{c.resolved ? 'Decided' : c.level === 'confirm' ? 'To confirm' : 'Suggested'}</span>
      </header>
      <p className="pc-q">{c.text}</p>
      <p className="pc-why"><b>Why it matters.</b> {c.why}</p>
      {c.where.length > 0 && <p className="pc-where"><b>Applies to.</b> {c.where.join(', ')}</p>}
      <div className="pc-opts" role="radiogroup" aria-label={c.title}>
        {c.choices.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={c.choice === o.id} className={`pc-opt ${c.choice === o.id ? 'on' : ''}`} onClick={() => pick(o.id)}>
            <span className="pc-radio" aria-hidden="true" />
            <span><b>{o.label}</b><small>{o.text}</small></span>
          </button>
        ))}
      </div>
      {c.resolved && <p className="group-note">This prints in the tech pack.</p>}
    </article>
  );
}

/** All checks as cards: the confirm ones first. */
export function CheckList({ checks }: { checks: ProductionCheck[] }) {
  const sorted = [...checks].sort((a, b) => Number(a.resolved) - Number(b.resolved) || Number(a.level === 'advice') - Number(b.level === 'advice'));
  return <div className="pc-list">{sorted.map((c) => <CheckCard key={c.id} c={c} />)}</div>;
}

/** Count line and one chip per check, for under the tech pack note. */
export function CheckSummary({ onJump }: { onJump?: () => void }) {
  const { checks, open } = useChecks();
  if (!checks.length) return <div className="pc-summary clear"><Icon name="check" size={18} /><span>No production checks for this garment.</span></div>;
  const advice = checks.filter((c) => c.level === 'advice' && !c.resolved).length;
  return (
    <div className={`pc-summary ${open ? 'attn' : 'clear'}`} role="group" aria-label="Production checks summary">
      <div className="pc-sum-head">
        <Icon name={open ? 'info' : 'check'} size={18} />
        <b>{open ? `${open} production ${open === 1 ? 'check needs' : 'checks need'} an answer` : 'Every production check is answered'}</b>
        {advice > 0 && <span className="muted">{advice} {advice === 1 ? 'suggestion' : 'suggestions'}</span>}
        {onJump && <button className="btn small" onClick={onJump}>Go to checks</button>}
      </div>
      <ul className="pc-chips">
        {checks.map((c) => <li key={c.id} className={c.resolved ? 'done' : c.level === 'confirm' ? 'open' : 'advice'}>{c.resolved ? 'Decided' : c.level === 'confirm' ? 'To confirm' : 'Suggested'}: {c.title}</li>)}
      </ul>
    </div>
  );
}
