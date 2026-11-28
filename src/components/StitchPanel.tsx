// Stitching in the Seams workspace: pick a seam, hem or detail (or a whole group, or the garment), then set its stitch
// type, finish, stitches per inch, thread, thread colour and whether it is construction or a design topstitch.
import { useMemo, useState } from 'react';
import { usePick } from '../store';
import { stitchTargets, type StitchTarget } from '../data/construction';
import type { StitchEdit } from '../data/edits';
import { FINISHES, FINISH_INFO, STITCH_INFO, STITCH_TYPES, THREADS, THREAD_INFO, needlesOf, purposeWords, spiOf, stitchLengthCm, stitchName, stitchOverlock, stitchRows, threadTicket, type StitchRow } from '../data/stitches';
import { ColorField, Disclosure, NumInput, Row, Seg } from './controls';

type Scope = 'one' | 'group' | 'all';

/** Small picture of what a stitch looks like on each face: straight lines, loops, a zigzag. Drawn from the same rows the 3D view uses. */
export function StitchDiagram({ type, finish, needles }: { type: StitchTarget['spec']['type']; finish?: StitchTarget['spec']['finish']; needles?: number }) {
  const rows = stitchRows({ type, finish, needles: needles as 1 | 2 | 3 | undefined, purpose: 'design' }, type === 'bartack' ? 'bartack' : 'topstitch');
  const face = (f: 'outside' | 'inside', title: string) => {
    const rs = rows.filter((r) => r.face === f);
    return (
      <figure className="st-face">
        <svg viewBox="0 0 120 34" role="img" aria-label={`${title}: ${f === 'outside' ? STITCH_INFO[type].outside : STITCH_INFO[type].inside}`}>
          <rect x="0" y="0" width="120" height="34" rx="6" className="st-cloth" />
          {rs.length === 0 && <text x="60" y="20" textAnchor="middle" className="st-none">Not visible</text>}
          {rs.map((r, i) => <Row2 key={i} r={r} i={i} n={rs.length} />)}
        </svg>
        <figcaption>{title}</figcaption>
      </figure>
    );
  };
  return <div className="st-diagram">{face('outside', 'Outside')}{face('inside', 'Inside')}</div>;
}

function Row2({ r, i, n }: { r: StitchRow; i: number; n: number }) {
  const y = n === 1 ? 17 : 8 + (i * 18) / Math.max(1, n - 1);
  const h = Math.max(4, Math.min(26, r.width * 40));
  const cy = r.look === 'lock' || r.look === 'dot' || r.look === 'tack' || r.look === 'chain' ? y : 17;
  const xs = Array.from({ length: 11 }, (_, k) => 8 + k * 10);
  switch (r.look) {
    case 'lock': return <g className="st-thread">{xs.slice(0, -1).map((x) => <line key={x} x1={x} x2={x + 8} y1={cy} y2={cy} />)}</g>;
    case 'dot': return <g className="st-thread faint">{xs.map((x) => <circle key={x} cx={x + 4} cy={cy} r="0.9" />)}</g>;
    case 'tack': return <g className="st-thread">{xs.map((x) => <line key={x} x1={x + 2} x2={x + 6} y1={cy + 1.5} y2={cy - 1.5} />)}</g>;
    case 'chain': return <g className="st-thread">{xs.slice(0, -1).map((x) => <path key={x} d={`M${x} ${cy - 3} L${x + 5} ${cy + 3} L${x + 10} ${cy - 3}`} fill="none" />)}</g>;
    case 'zig': return <path className="st-thread" fill="none" d={`M8 ${17 - h / 2} ${xs.slice(1).map((x, k) => `L${x} ${k % 2 ? 17 - h / 2 : 17 + h / 2}`).join(' ')}`} />;
    case 'cover': return <g className="st-thread"><path fill="none" d={`M8 ${17 - 10} ${xs.slice(1).map((x, k) => `L${x} ${k % 2 ? 17 - 10 : 17 + 10}`).join(' ')}`} /></g>;
    case 'ovl': case 'ovl4': case 'safety': return (
      <g className="st-thread">
        <rect x="8" y="7" width="104" height="14" rx="2" className="st-band" />
        {xs.slice(0, -1).map((x) => <line key={x} x1={x} x2={x + 6} y1="7" y2="21" />)}
        <line x1="8" x2="112" y1="26" y2="26" />{r.look !== 'ovl' && <line x1="8" x2="112" y1="29" y2="29" />}
      </g>
    );
    case 'ladder': return <g className="st-thread"><line x1="8" x2="112" y1="9" y2="9" /><line x1="8" x2="112" y1="25" y2="25" />{xs.map((x) => <line key={x} x1={x} x2={x} y1="9" y2="25" />)}</g>;
    case 'flatloop': return <g className="st-thread">{xs.slice(0, -1).map((x) => <path key={x} d={`M${x} 17 q5 -10 10 0`} fill="none" />)}</g>;
    case 'satin': return <g className="st-thread">{Array.from({ length: 14 }, (_, k) => <line key={k} x1={44 + k * 2.5} x2={44 + k * 2.5} y1="11" y2="23" />)}</g>;
    case 'bind': return <rect x="8" y="9" width="104" height="16" className="st-band" />;
    default: return <path className="st-thread" fill="none" d={`M8 24 ${xs.slice(1).map((x, k) => `L${x} ${k % 2 ? 24 : 18}`).join(' ')}`} />;
  }
}

export default function StitchPanel() {
  const { project, setStitch, set, showConstruction } = usePick('project', 'setStitch', 'set', 'showConstruction');
  const targets = useMemo(() => stitchTargets(project.garment, project.pieces, project.edits), [project.garment, project.pieces, project.edits]);
  const [selKey, setSel] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('one');
  const sel = targets.find((t) => t.key === selKey) ?? null;
  const groups = ['Seams', 'Topstitching', 'Hems and edges', 'Details'] as const;
  const changed = new Set(Object.keys(project.edits?.stitches ?? {}));

  const keysFor = (t: StitchTarget): string[] => scope === 'one' ? [t.key] : scope === 'group' ? targets.filter((x) => x.group === t.group).map((x) => x.key) : targets.map((x) => x.key);
  const apply = (patch: StitchEdit) => { if (sel) setStitch(keysFor(sel), patch); };
  const s = sel?.spec;
  const hasTop = (seamId?: string) => !!seamId && targets.some((t) => t.key === `top:${seamId}`);

  return (
    <Disclosure id="con-stitch" title="Stitching" icon="seams" count={targets.length}>
      <p className="group-note">Every line of stitching, with how it is made. Construction stitching is tonal and holds the garment together. Only a design topstitch is meant to show.</p>
      <Row label="Show construction stitching on the chart"><button className={`btn sm ${showConstruction ? 'primary' : ''}`} aria-pressed={showConstruction} onClick={() => set({ showConstruction: !showConstruction })}>{showConstruction ? 'On' : 'Off'}</button></Row>
      {groups.map((g) => {
        const list = targets.filter((t) => t.group === g);
        if (!list.length) return null;
        return (
          <div key={g}>
            <div className="sublabel">{g}</div>
            <ul className="seam-list">
              {list.map((t) => (
                <li key={t.key} className={`seam-item st-item ${t.key === selKey ? 'hover' : ''}`}>
                  <button className="st-pick" aria-pressed={t.key === selKey} onClick={() => { setSel(t.key === selKey ? null : t.key); set({ hoverSeam: t.seamId ?? null }); }}>
                    <span className="seam-name">{t.label}<small>{stitchName(t.spec)}{t.spec.finish && !stitchOverlock(t.spec.type) && t.kind === 'seam' ? `, ${FINISH_INFO[t.spec.finish].name.toLowerCase()}` : ''}{changed.has(t.key) ? ', changed' : ''}</small></span>
                    <span className={`st-tag ${t.spec.purpose === 'design' ? 'design' : ''}`}>{t.spec.purpose === 'design' ? 'Design' : 'Construction'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      {sel && s && (
        <section className="tool-card st-card" aria-label={`Stitch for ${sel.label}`}>
          <h3>{sel.label}</h3>
          <Row label="Change"><Seg label="Which places to change" value={scope} options={[{ id: 'one', label: 'This one' }, { id: 'group', label: `All ${sel.group.toLowerCase()}` }, { id: 'all', label: 'Whole garment' }]} onChange={setScope} /></Row>
          <div className="frow"><label htmlFor="st-type">Stitch type</label>
            <select id="st-type" className="sel" value={s.type} onChange={(e) => apply({ type: e.target.value as StitchEdit['type'], thread: undefined, spi: undefined })}>
              {STITCH_TYPES.map((t) => <option key={t} value={t}>{stitchName({ type: t })}</option>)}
            </select>
          </div>
          {sel.kind === 'seam' && !stitchOverlock(s.type) && s.type !== '406' && s.type !== '605' && s.type !== '607' && (
            <div className="frow"><label htmlFor="st-finish">Seam finish</label>
              <select id="st-finish" className="sel" value={s.finish ?? 'overlocked'} onChange={(e) => apply({ finish: e.target.value as StitchEdit['finish'] })}>
                {FINISHES.map((f) => <option key={f} value={f}>{FINISH_INFO[f].name}</option>)}
              </select>
            </div>
          )}
          {(s.type === '301' || s.type === '401' || s.type === '304') && sel.kind !== 'seam' && sel.kind !== 'buttonhole' && (
            <Row label="Needles"><Seg label="Needle rows" value={String(needlesOf(s)) as '1' | '2' | '3'} options={[{ id: '1', label: '1' }, { id: '2', label: '2' }, { id: '3', label: '3' }]} onChange={(v) => apply({ needles: Number(v) as 1 | 2 | 3 })} /></Row>
          )}
          <Row label="Stitches per inch"><NumInput label="Stitches per inch" value={spiOf(s)} min={4} max={24} step={1} digits={0} onChange={(v) => apply({ spi: Math.round(v) })} /></Row>
          <p className="group-note">{(stitchLengthCm(s) * 10).toFixed(1)} mm per stitch as drawn.</p>
          <div className="frow"><label htmlFor="st-thread">Thread</label>
            <select id="st-thread" className="sel" value={s.thread ?? 'poly-core'} onChange={(e) => apply({ thread: e.target.value as StitchEdit['thread'] })}>
              {THREADS.map((t) => <option key={t} value={t}>{THREAD_INFO[t].name}</option>)}
            </select>
          </div>
          <p className="group-note">{threadTicket(s)}</p>
          <Row label="Thread colour"><Seg label="Thread colour" value={s.colorMode === 'custom' ? 'custom' : 'match'} options={[{ id: 'match', label: 'Match fabric' }, { id: 'custom', label: 'Choose' }]} onChange={(v) => apply(v === 'match' ? { colorMode: 'match' } : { colorMode: 'custom', color: s.color ?? '#c9933a' })} /></Row>
          {s.colorMode === 'custom' && <ColorField label="Thread colour" value={s.color ?? '#c9933a'} onChange={(c) => apply({ colorMode: 'custom', color: c })} />}
          <Row label="Purpose"><Seg label="Purpose" value={s.purpose === 'design' ? 'design' : 'construction'} options={[{ id: 'construction', label: 'Construction' }, { id: 'design', label: 'Design topstitch' }]} onChange={(v) => apply({ purpose: v })} /></Row>
          <p className="group-note">{purposeWords(s)}.{s.purpose === 'design' && s.colorMode !== 'custom' ? ' Matched thread makes a design topstitch subtle. Choose a colour to make it show.' : ''}</p>

          <div className="sublabel">What this stitch is</div>
          <p className="group-note"><b>{stitchName(s)}.</b> {STITCH_INFO[s.type].explain}</p>
          <StitchDiagram type={s.type} finish={sel.kind === 'seam' ? s.finish : undefined} needles={needlesOf(s)} />
          <p className="group-note">Outside: {STITCH_INFO[s.type].outside}. Inside: {STITCH_INFO[s.type].inside}.</p>

          <div className="row wrap">
            {sel.kind === 'seam' && !hasTop(sel.seamId) && <button className="btn" onClick={() => setStitch([`top:${sel.seamId}`], { type: '301', purpose: 'design', colorMode: 'custom', color: '#c9933a', needles: 1 })}>Add a topstitch beside this seam</button>}
            {sel.kind === 'topstitch' && <button className="btn" onClick={() => { setStitch([sel.key], { off: true }); setSel(null); }}>Remove this topstitch</button>}
            <button className="btn ghost" disabled={!changed.has(sel.key)} onClick={() => setStitch(keysFor(sel), null)}>Back to the style&apos;s stitch</button>
          </div>
        </section>
      )}
    </Disclosure>
  );
}
