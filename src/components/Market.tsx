import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { shallow } from 'zustand/shallow';
import { useStore, type Project } from '../store';
import { CATALOG, migrateGarment } from '../data/catalog';
import { samplePoly } from '../lib/geometry';
import Icon from './Icon';
import { cloudConfigured, OAUTH_PROVIDERS, supabase } from '../lib/supabase';
import { CATEGORIES, CATEGORY_LABEL, MAX_PRICE_CENTS, MIN_PRICE_CENTS, PRICE_STEP_CENTS, creatorShareCents, formatPrice, type MarketCategory } from '../lib/market/rules';
import {
  buyPattern, connectStatus, downloadPattern, ensureCloudProject, inviteMember, listCloudProjects, listMembers, listPatterns,
  ownedPatternIds, previewUrl, removeInvite, removeMember, sellPattern, startOnboarding, cloudIdOf,
  type CloudProject, type MarketPattern, type Member, type Role,
} from '../lib/market/client';
import { beginShared, initCloud, installCloudSync, openShared, refreshProfile, say, signOut, tryEdit, useCloud } from '../lib/market/session';
import { importTechitFile } from './uiData';
import { flushSave, openProject, since } from './nav';

/* Creator marketplace and shared projects. Everything here is hidden (or shows a short "not set up yet" note) when
   the Supabase env vars are missing, so the local app is unchanged. */

// ---------------------------------------------------------------- shared sheet shell

function Sheet({ title, labelId, onClose, children, wide }: { title: ReactNode; labelId: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = root.current?.querySelector<HTMLElement>('input, textarea, button:not(.sheet-x)');
    first?.focus();
    return () => prev?.focus?.();
  }, []);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, a[href]') ?? [])];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
    else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
  };
  return createPortal(
    <div className="sheet-backdrop mk-backdrop" onClick={onClose} onKeyDown={key}>
      <div ref={root} className={`sheet material mk-sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelId} onClick={(e) => e.stopPropagation()}>
        <div className="mk-sheet-head">
          <h2 id={labelId}>{title}</h2>
          <button className="icon-btn sheet-x" aria-label="Close" title="Close" onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

// ---------------------------------------------------------------- sign in

function SignInSheet() {
  const set = useCloud((s) => s.set);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const close = () => set({ signIn: false });
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { setError('Enter a valid email.'); return; }
    setState('sending'); setError(null);
    try {
      const sb = await supabase();
      const { error: err } = await sb.auth.signInWithOtp({ email: v, options: { emailRedirectTo: window.location.origin } });
      if (err) throw new Error(err.status === 429 ? 'Too many tries. Wait a minute and try again.' : 'Could not send the link. Try again.');
      setState('sent');
    } catch (x) { setError(errText(x)); setState('idle'); }
  };
  const oauth = async (provider: 'google' | 'apple' | 'github') => {
    const sb = await supabase();
    await sb.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } });
  };
  const label = { google: 'Google', apple: 'Apple', github: 'GitHub' } as const;
  return (
    <Sheet title="Sign in" labelId="mk-signin" onClose={close}>
      {state === 'sent' ? (
        <div className="mk-note">
          <Icon name="check" size={20} />
          <p>Check <b>{email.trim()}</b> for a sign in link. You can close this.</p>
        </div>
      ) : (
        <form className="mk-form" onSubmit={send}>
          <p className="mk-sub">Sign in to buy and sell patterns and to share projects. Your projects on this device stay as they are.</p>
          <label className="field-label" htmlFor="mk-email">Email</label>
          <input id="mk-email" className="txt wide mk-input" type="email" autoComplete="email" inputMode="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          {error && <p className="mk-error" role="alert">{error}</p>}
          <button className="btn primary block mk-big" type="submit" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Email me a sign in link'}</button>
          {OAUTH_PROVIDERS.length > 0 && <div className="mk-or" aria-hidden="true"><span>or</span></div>}
          {OAUTH_PROVIDERS.map((p) => (
            <button key={p} type="button" className="btn block mk-big" onClick={() => void oauth(p)}>Continue with {label[p]}</button>
          ))}
        </form>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- marketplace screen

type Tab = MarketCategory | 'all';
const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'All' }, ...CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABEL[c] }))];

function Marketplace() {
  const { set, user } = useCloud((s) => ({ set: s.set, user: s.user }), shallow);
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<MarketPattern[] | null>(null);
  const [owned, setOwned] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const close = () => set({ market: false });

  useEffect(() => { const t = setTimeout(() => setQ(query), 250); return () => clearTimeout(t); }, [query]);
  useEffect(() => {
    if (!cloudConfigured) return;
    let live = true;
    setError(null);
    listPatterns({ category: tab, query: q }).then((r) => { if (live) setItems(r); }).catch((e) => { if (live) { setItems([]); setError(errText(e)); } });
    return () => { live = false; };
  }, [tab, q]);
  useEffect(() => {
    if (!cloudConfigured || !user) { setOwned(new Set()); return; }
    void ownedPatternIds(user.id).then(setOwned).catch(() => undefined);
  }, [user]);

  const buy = async (p: MarketPattern) => {
    if (!user) { set({ signIn: true }); return; }
    setBusy(p.id);
    try { await buyPattern(p.id); } catch (e) { say(errText(e)); setBusy(null); }
  };
  const openOwned = async (p: MarketPattern) => {
    setBusy(p.id);
    try {
      const file = await downloadPattern(p.id, p.title);
      const r = await importTechitFile(file);
      const first = r.projects[0];
      if (!first) throw new Error('This pattern file is empty.');
      set({ market: false });
      openProject(first);
      say(`Opened "${p.title}". It is saved under Imported.`);
    } catch (e) { say(errText(e)); }
    setBusy(null);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !useCloud.getState().signIn && !useCloud.getState().sell) close(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  return (
    <section className="mk-layer" role="dialog" aria-modal="true" aria-labelledby="mk-title">
      <header className="mk-bar material">
        <button className="btn ghost" onClick={close} aria-label="Back"><Icon name="chevronLeft" size={16} /> Back</button>
        <h1 id="mk-title" className="mk-title">Marketplace</h1>
        {cloudConfigured && (
          <label className="mk-search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search patterns" aria-label="Search patterns" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        )}
        <div className="spacer" />
        {cloudConfigured && (user ? (
          <>
            <button className="btn" onClick={() => set({ sell: true })}><Icon name="tag" size={16} /> Sell a pattern</button>
            <button className="btn ghost" onClick={() => void signOut()} title={user.email ?? undefined}>Sign out</button>
          </>
        ) : (
          <button className="btn primary" onClick={() => set({ signIn: true })}>Sign in</button>
        ))}
      </header>

      {!cloudConfigured ? (
        <div className="mk-empty">
          <Icon name="tag" size={28} />
          <h3>Marketplace not set up yet</h3>
          <p>Buying, selling and shared projects turn on once this site is connected to its account service. Everything else works as before.</p>
        </div>
      ) : (
        <>
          <div className="mk-tabs">
            <div className="seg" role="tablist" aria-label="Category">
              {TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
              ))}
            </div>
          </div>
          <div className="mk-body" role="tabpanel" aria-busy={items === null}>
            {error && <p className="mk-error" role="alert">{error}</p>}
            {items === null ? (
              <ul className="mk-grid" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <li key={i} className="mk-card mk-skel"><div className="mk-art" /></li>)}</ul>
            ) : items.length === 0 ? (
              <div className="mk-empty">
                <Icon name="search" size={28} />
                <h3>{q ? 'No patterns match' : 'No patterns here yet'}</h3>
                <p>{q ? 'Try another word or category.' : 'Be the first: open a project and choose Sell a pattern.'}</p>
              </div>
            ) : (
              <ul className="mk-grid">
                {items.map((p) => {
                  const mine = user?.id === p.creator_id;
                  const have = mine || owned.has(p.id);
                  const src = previewUrl(p.preview_path);
                  return (
                    <li key={p.id} className="mk-card">
                      <div className="mk-art">
                        {src ? <img src={src} alt={`Preview of ${p.title}`} loading="lazy" decoding="async" width={320} height={320} /> : <Icon name="garment" size={32} />}
                        <span className="badge on-art">{CATEGORY_LABEL[p.category]}</span>
                      </div>
                      <div className="mk-info">
                        <b className="mk-name" title={p.title}>{p.title}</b>
                        <small>by {p.creator_name || 'a creator'}</small>
                      </div>
                      <div className="mk-foot">
                        <span className="mk-price">{formatPrice(p.price_cents, p.currency)}</span>
                        {have ? (
                          <button className="btn small" disabled={busy === p.id} onClick={() => void openOwned(p)} aria-label={`Open ${p.title}`}>{busy === p.id ? 'Opening…' : 'Open'}</button>
                        ) : (
                          <button className="btn primary small" disabled={busy === p.id} onClick={() => void buy(p)} aria-label={`Buy ${p.title} for ${formatPrice(p.price_cents, p.currency)}`}>{busy === p.id ? 'Opening checkout…' : 'Buy'}</button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- sell

const marketCategoryOf = (garment: string): MarketCategory => {
  const st = CATALOG.find((x) => x.id === migrateGarment(garment));
  if (!st) return 'shirts';
  if (st.category === 'headwear') return 'hats';
  if (st.category === 'bottoms') return 'pants';
  return st.family === 'jacket' ? 'jackets' : 'shirts';
};

/** A square preview: the 3D view if it can be read, else a drawing of the pattern pieces. */
async function capturePreview(project: Project): Promise<Blob> {
  const size = 640;
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const ctx = out.getContext('2d')!;
  const css = getComputedStyle(document.documentElement);
  ctx.fillStyle = css.getPropertyValue('--viewport').trim() || '#f2f2f7';
  ctx.fillRect(0, 0, size, size);
  let drew = false;
  const view = document.querySelector('.viewport canvas') as HTMLCanvasElement | null;
  if (view && view.width > 0 && view.height > 0) {
    try {
      const url = view.toDataURL('image/png');
      const img = new Image();
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('no image')); img.src = url; });
      const s = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      drew = true;
    } catch { drew = false; }
  }
  if (!drew) {
    const polys = project.pieces.map((pc) => samplePoly(pc.points, 10).map((p) => ({ x: p.x + pc.offset.x, y: p.y + pc.offset.y })));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of polys) for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    if (isFinite(x0)) {
      const k = (size * 0.86) / Math.max(x1 - x0, y1 - y0);
      const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
      ctx.strokeStyle = css.getPropertyValue('--outline').trim() || '#1c1c1e';
      ctx.lineWidth = 3;
      for (const poly of polys) {
        ctx.beginPath();
        poly.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, ox + (p.x - x0) * k, oy + (p.y - y0) * k));
        ctx.closePath(); ctx.stroke();
      }
    }
  }
  const webp = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/webp', 0.86));
  if (webp && webp.type === 'image/webp') return webp;
  return new Promise<Blob>((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('Could not make a preview.'))), 'image/png'));
}

function SellSheet() {
  const { set, user, profile } = useCloud((s) => ({ set: s.set, user: s.user, profile: s.profile }), shallow);
  const project = useStore((s) => s.project);
  const [status, setStatus] = useState<'checking' | 'onboard' | 'ready'>('checking');
  const [title, setTitle] = useState(project.name);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<MarketCategory>(() => marketCategoryOf(project.garment));
  const [price, setPrice] = useState(400);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const close = () => set({ sell: false });

  useEffect(() => {
    if (!user) return;
    if (profile?.stripe_onboarded) { setStatus('ready'); return; }
    connectStatus().then(async (s) => { if (s.onboarded) await refreshProfile(); setStatus(s.onboarded ? 'ready' : 'onboard'); }).catch((e) => { setError(errText(e)); setStatus('onboard'); });
  }, [user, profile?.stripe_onboarded]);

  const retake = useCallback(async () => {
    try {
      const blob = await capturePreview(project);
      setPreview((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) }; });
    } catch (e) { setError(errText(e)); }
  }, [project]);
  useEffect(() => { if (status === 'ready' && !preview) void retake(); }, [status, preview, retake]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  if (!user) {
    return (
      <Sheet title="Sell a pattern" labelId="mk-sell" onClose={close}>
        <p className="mk-sub">Sign in first to sell your patterns.</p>
        <button className="btn primary block mk-big" onClick={() => set({ sell: false, signIn: true })}>Sign in</button>
      </Sheet>
    );
  }

  const publish = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      flushSave();
      await sellPattern(user.id, project, { title, description, category, priceCents: price, styleId: project.garment }, preview.blob);
      setDone(true);
    } catch (e) { setError(errText(e)); }
    setBusy(false);
  };
  const onboard = async () => {
    setBusy(true); setError(null);
    try { await startOnboarding(); } catch (e) { setError(errText(e)); setBusy(false); }
  };

  return (
    <Sheet title={<>Sell a pattern <small>{project.name}</small></>} labelId="mk-sell" onClose={close} wide>
      {done ? (
        <div className="mk-note mk-pulse" role="status">
          <Icon name="check" size={20} />
          <p><b>{title.trim()}</b> is now in the Marketplace.</p>
          <button className="btn primary" onClick={() => set({ sell: false, market: true })}>View in Marketplace</button>
        </div>
      ) : status === 'checking' ? (
        <p className="mk-sub" role="status">Checking your payout account…</p>
      ) : status === 'onboard' ? (
        <div className="mk-form">
          <p className="mk-sub">tech-it uses Stripe to pay you. Set up payouts once, then sell any project for $3 to $5. You keep 85% of each sale, minus Stripe's card fee.</p>
          {error && <p className="mk-error" role="alert">{error}</p>}
          <button className="btn primary block mk-big" disabled={busy} onClick={() => void onboard()}>{busy ? 'Opening Stripe…' : 'Set up payouts with Stripe'}</button>
        </div>
      ) : (
        <div className="mk-sell">
          <div className="mk-sell-art">
            {preview ? <img src={preview.url} alt="Preview of this pattern" width={240} height={240} /> : <div className="mk-skel mk-art" />}
            <button className="btn small" onClick={() => void retake()}><Icon name="refresh" size={14} /> Retake from 3D view</button>
          </div>
          <div className="mk-form">
            <label className="field-label" htmlFor="mk-t">Name</label>
            <input id="mk-t" className="txt wide mk-input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
            <label className="field-label" htmlFor="mk-d">Description</label>
            <textarea id="mk-d" className="txt wide mk-input mk-area" maxLength={1000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Fit, fabric, what makes it special" />
            <span className="field-label" id="mk-c">Category</span>
            <div className="seg full" role="radiogroup" aria-labelledby="mk-c">
              {CATEGORIES.map((c) => <button key={c} role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{CATEGORY_LABEL[c]}</button>)}
            </div>
            <label className="field-label mk-price-row" htmlFor="mk-p"><span>Price</span><b className="mk-price">{formatPrice(price)}</b></label>
            <input id="mk-p" type="range" min={MIN_PRICE_CENTS} max={MAX_PRICE_CENTS} step={PRICE_STEP_CENTS} value={price} onChange={(e) => setPrice(Number(e.target.value))} aria-valuetext={formatPrice(price)} />
            <small className="mk-sub">You get {formatPrice(creatorShareCents(price))} per sale before Stripe's card fee.</small>
            {error && <p className="mk-error" role="alert">{error}</p>}
            <div className="flow-actions">
              <div className="spacer" />
              <button className="btn" onClick={close}>Cancel</button>
              <button className="btn primary" disabled={busy || !preview || !title.trim()} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish'}</button>
            </div>
          </div>
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- share

function ShareSheet() {
  const { set, user } = useCloud((s) => ({ set: s.set, user: s.user }), shallow);
  const project = useStore((s) => s.project);
  const [cloudId, setCloudId] = useState<string | null>(() => cloudIdOf(project.id));
  const [list, setList] = useState<{ members: Member[]; invites: { email: string; role: Role }[] } | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => set({ share: false });
  const reload = useCallback(async (id: string) => { try { setList(await listMembers(id)); } catch (e) { setError(errText(e)); } }, []);
  useEffect(() => { if (cloudId && user) void reload(cloudId); }, [cloudId, user, reload]);

  if (!user) {
    return (
      <Sheet title="Share with people" labelId="mk-share" onClose={close}>
        <p className="mk-sub">Sign in to share this project with people who can edit or view it.</p>
        <button className="btn primary block mk-big" onClick={() => set({ share: false, signIn: true })}>Sign in</button>
      </Sheet>
    );
  }
  const myRole = list?.members.find((m) => m.user_id === user.id)?.role ?? (cloudId ? null : 'owner');
  const isOwner = myRole === 'owner';

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      flushSave();
      const id = cloudId ?? await ensureCloudProject(useStore.getState().project);
      await inviteMember(id, email, role);
      if (!cloudId) { setCloudId(id); beginShared(project.id, id); }
      say(`Invited ${email.trim()}. They see it under Shared projects after signing in.`);
      setEmail('');
      await reload(id);
    } catch (x) { setError(errText(x)); }
    setBusy(false);
  };
  const roleText = (r: Role) => (r === 'owner' ? 'Owner' : r === 'editor' ? 'Can edit' : 'Can view');

  return (
    <Sheet title={<>Share <small>{project.name}</small></>} labelId="mk-share" onClose={close}>
      {!cloudId && <p className="mk-sub">Sharing keeps a copy of this project online, so the people you invite can open it. One person edits at a time; everyone else sees it read only until they are done.</p>}
      {isOwner && (
        <form className="mk-form" onSubmit={invite}>
          <label className="field-label" htmlFor="mk-inv">Invite by email</label>
          <div className="mk-invite">
            <input id="mk-inv" className="txt wide mk-input" type="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            <div className="seg" role="radiogroup" aria-label="Access">
              <button type="button" role="radio" aria-checked={role === 'editor'} className={role === 'editor' ? 'on' : ''} onClick={() => setRole('editor')}>Can edit</button>
              <button type="button" role="radio" aria-checked={role === 'viewer'} className={role === 'viewer' ? 'on' : ''} onClick={() => setRole('viewer')}>Can view</button>
            </div>
          </div>
          {error && <p className="mk-error" role="alert">{error}</p>}
          <button className="btn primary block" type="submit" disabled={busy || !email.trim()}>{busy ? 'Sharing…' : 'Invite'}</button>
        </form>
      )}
      {list && (
        <ul className="mk-members" aria-label="People with access">
          {list.members.map((m) => (
            <li key={m.user_id}>
              <span className="mk-avatar" aria-hidden="true">{(m.name || '?').slice(0, 1).toUpperCase()}</span>
              <span className="mk-member-text"><b>{m.user_id === user.id ? `${m.name} (you)` : m.name}</b><small>{roleText(m.role)}</small></span>
              {isOwner && m.role !== 'owner' && <button className="btn small danger" onClick={() => void removeMember(cloudId!, m.user_id).then(() => reload(cloudId!)).catch((e) => setError(errText(e)))}>Remove</button>}
            </li>
          ))}
          {list.invites.map((i) => (
            <li key={i.email}>
              <span className="mk-avatar" aria-hidden="true">@</span>
              <span className="mk-member-text"><b>{i.email}</b><small>{roleText(i.role)} · invited, not signed up yet</small></span>
              {isOwner && <button className="btn small danger" onClick={() => void removeInvite(cloudId!, i.email).then(() => reload(cloudId!)).catch((e) => setError(errText(e)))}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- pieces used by Home, the top bar and App

/** Mounts the marketplace layers and starts the session (no-op without env vars). */
export function MarketRoot() {
  const { market, signIn, sell, share, toast } = useCloud((s) => ({ market: s.market, signIn: s.signIn, sell: s.sell, share: s.share, toast: s.toast }), shallow);
  useEffect(() => { installCloudSync(); void initCloud(); }, []);
  return (
    <>
      {market && <Marketplace />}
      {sell && cloudConfigured && <SellSheet />}
      {share && cloudConfigured && <ShareSheet />}
      {signIn && cloudConfigured && <SignInSheet />}
      {toast && createPortal(<div className="toast material mk-toast" role="status">{toast}</div>, document.body)}
    </>
  );
}

export const openMarket = () => useCloud.getState().set({ market: true });
export const openSell = () => useCloud.getState().set({ sell: true });
export const openShare = () => useCloud.getState().set({ share: true });

/** Shown in the top bar while a shared project is open. */
export function CollabStatus() {
  const collab = useCloud((s) => s.collab);
  if (!collab) return null;
  if (collab.mode === 'loading') return <span className="mk-collab" role="status"><Icon name="share" size={14} /> Checking…</span>;
  if (collab.mode === 'editing') {
    return <span className="mk-collab is-editing" role="status" title="Shared project. Others see it read only while you edit."><Icon name="unlock" size={14} /> {collab.saving ? 'Saving online…' : 'Shared · You are editing'}</span>;
  }
  if (collab.role === 'viewer') return <span className="mk-collab" role="status"><Icon name="eye" size={14} /> View only</span>;
  return (
    <span className="mk-collab is-locked" role="status">
      <Icon name="lock" size={14} />
      <span>{collab.free ? 'Nobody is editing now' : `Being edited by ${collab.holder ?? 'someone'}`}</span>
      <button className="btn small" disabled={!collab.free} onClick={() => void tryEdit()} title={collab.free ? 'Start editing' : 'Available when they finish'}>Ask to edit</button>
    </span>
  );
}

/** Home: projects in the cloud that you own or that were shared with you. */
export function SharedProjects() {
  const user = useCloud((s) => s.user);
  const screen = useStore((s) => s.screen);
  const [list, setList] = useState<CloudProject[] | null>(null);
  useEffect(() => {
    if (!cloudConfigured || !user || screen !== 'home') return;
    let live = true;
    listCloudProjects(user.id).then((r) => { if (live) setList(r); }).catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [user, screen]);
  const roleText = useMemo(() => ({ owner: 'You own it', editor: 'Can edit', viewer: 'Can view' } as const), []);
  if (!cloudConfigured || !user || !list || list.length === 0) return null;
  const open = async (cp: CloudProject) => {
    try { await openShared(cp, openProject); } catch (e) { say(errText(e)); }
  };
  return (
    <section className="imported" aria-labelledby="shared-h">
      <div className="home-section-head"><h2 id="shared-h">Shared projects</h2><span className="muted">One person edits at a time.</span></div>
      <ul className="imp-list">
        {list.map((cp) => (
          <li key={cp.id} className="imp-row">
            <button className="imp-open" onClick={() => void open(cp)} aria-label={`Open ${cp.name}`}>
              <span className="imp-art mk-shared-art"><Icon name={cp.role === 'viewer' ? 'eye' : 'share'} size={20} /></span>
              <span className="imp-text"><b>{cp.name}</b><small>{roleText[cp.role]} · {since(Date.parse(cp.updated_at))}</small></span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
