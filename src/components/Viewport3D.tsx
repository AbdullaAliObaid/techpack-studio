import { useEffect, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import { useStore, usePick } from '../store';
import { CheckPreview } from './ProductionChecks';
import { hitCloth, focusHitMember } from '../three/hitCloth';
import { SKIN_TONES } from '../three/body';
import { MODES } from '../sim/pose';
import { fabricById } from '../data/fabrics';
import ClothView from '../three/ClothView';
import { VIEW_DPR, SHADOW_MAP, captureOnDemand } from '../three/viewQuality';
import StudioLight from '../three/StudioLight';
import BodyCard from './BodyPanel';
import MeasureOverlay from '../three/MeasureOverlay';
import { useCssVars } from './theme';
import { attachmentAt, inspectAttachment, inspectPiece } from './inspect';
import GarmentLoading from './GarmentLoading';
import Icon from './Icon';
import { PaneTitle } from './controls';
import { CATALOG, migrateGarment } from '../data/catalog';
import { imageFileOf, openPhoto } from './editHelpers';

const Tgl = ({ on, icon, label, onChange }: { on: boolean; icon: string; label: string; onChange: (v: boolean) => void }) => (
  <button className={`tgl ${on ? 'on' : ''}`} aria-pressed={on} title={`${on ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => onChange(!on)}>
    <Icon name={icon} size={16} /><span>{label}</span>
  </button>
);

export default function Viewport3D() {
  const { setCollar, project, view3d, showBody, skin, showJoints, showGarment, showTape, units, set, draping, drapePeak, redrapeToken, simStatus, mode, pullMode, view3dMode } = usePick('setCollar', 'project', 'view3d', 'showBody', 'skin', 'showJoints', 'showGarment', 'showTape', 'units', 'set', 'draping', 'drapePeak', 'redrapeToken', 'simStatus', 'mode', 'pullMode', 'view3dMode');
  const { body, pieces, garment } = project;
  // C = camera, E = edit (not while typing)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || useStore.getState().screen !== 'editor') return;
      const k = e.key.toLowerCase();
      if (k === 'c') useStore.setState({ view3dMode: 'camera', pullMode: false });
      else if (k === 'e') useStore.setState({ view3dMode: 'edit' });
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const downAt = useRef<{ x: number; y: number; b: number } | null>(null);
  const tv = useCssVars(['--viewport', '--floor', '--hemi-ground', '--shadow-opacity'] as const);
  const stretch = view3d === 'stretch';
  const H = body.height;
  const peak = drapePeak;
  const peakFabric = fabricById(pieces.find((p) => p.role === 'front')?.fabric.id ?? 'canvas');

  const style = CATALOG.find((x) => x.id === migrateGarment(garment))?.name ?? 'Garment';
  return (
    <section className="pane view3d" aria-label="3D view">
    <PaneTitle icon="cube" title="3D view" meta={style}>
      <div className="seg" role="group" aria-label="3D view mode">
        <button className={!stretch ? 'on' : ''} aria-pressed={!stretch} onClick={() => set({ view3d: 'fabric' })}>Fabric</button>
        <button className={stretch ? 'on' : ''} aria-pressed={stretch} onClick={() => set({ view3d: 'stretch' })}>Stretch-Risk-O-Meter</button>
      </div>
    </PaneTitle>
    <div
      className="viewport"
      onPointerDown={(e) => { downAt.current = { x: e.clientX, y: e.clientY, b: e.button }; }}
      onPointerUp={(e) => {
        // a plain click on the garment (no drag, no orbit) marks that spot on the pattern
        const d = downAt.current; downAt.current = null;
        // Pull mode: a press on the cloth grabs it (src/three/Pull.tsx), it does not mark the pattern
        const stNow = useStore.getState();
        // Fabric workspace, Edit mode: Shift adds the piece under the pointer to the selection, Cmd or Ctrl toggles it
        if (d && d.b === 0 && (e.shiftKey || e.metaKey || e.ctrlKey) && !e.altKey && !stNow.pullMode && stNow.workspace === 'fabric' && stNow.view3dMode === 'edit' && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 4 && !(e.target as HTMLElement).closest('.vp-top, .vp-bottom, .body-card')) {
          const h = hitCloth(e.clientX, e.clientY);
          if (h && stNow.project.pieces.some((q) => q.id === h.pieceId)) {
            const cur = stNow.selPieces.length > 1 ? stNow.selPieces : stNow.selPiece ? [stNow.selPiece] : [];
            const has = cur.includes(h.pieceId);
            stNow.setSelPieces(e.shiftKey && !e.metaKey && !e.ctrlKey ? (has ? cur : [...cur, h.pieceId]) : has ? cur.filter((i) => i !== h.pieceId) : [...cur, h.pieceId]);
          }
          return;
        }
        if (!d || d.b !== 0 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || stNow.pullMode) return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
        const h = hitCloth(e.clientX, e.clientY);
        focusHitMember(h);
        useStore.setState({ probe: h ? { pieceId: h.pieceId, instance: h.instance ?? 0, x: h.x, y: h.y, at: Date.now() } : null });
      }}
      onDoubleClick={(e) => {
        // double click the garment: the piece under the pointer, or the trim on it, opens its inspector
        if (useStore.getState().pullMode || useStore.getState().view3dMode !== 'edit' || (e.target as HTMLElement).closest('.vp-top, .vp-bottom, .body-card')) return;
        const h = hitCloth(e.clientX, e.clientY);
        if (!h) return;
        focusHitMember(h);
        const a = attachmentAt(h.pieceId, h.instance ?? 0, h.x, h.y);
        if (a) inspectAttachment(a.id); else inspectPiece(h.pieceId, h.instance ?? 0);
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { const f = imageFileOf(e.dataTransfer.files); if (f) { e.preventDefault(); openPhoto(f); } }}
    >
      <CheckPreview />
      <Canvas shadows frameloop="demand" dpr={VIEW_DPR} gl={{ preserveDrawingBuffer: false, powerPreference: 'high-performance' }} onCreated={captureOnDemand} camera={{ position: [-H * 0.18, H * 0.6, H * 2.3], fov: 32, near: 1, far: 5000 }}>
        <color attach="background" args={[tv['--viewport'] || '#f2f2f7']} />
        <StudioLight />
        <hemisphereLight intensity={0.45} groundColor={tv['--hemi-ground'] || '#c9ccd3'} />
        <directionalLight position={[120, 260, 180]} intensity={1.9} castShadow shadow-mapSize={[SHADOW_MAP, SHADOW_MAP]} shadow-bias={-0.0004}
          shadow-camera-left={-120} shadow-camera-right={120} shadow-camera-top={220} shadow-camera-bottom={-20} shadow-camera-far={800} />
        <directionalLight position={[-160, 140, -120]} intensity={0.55} />
        <directionalLight position={[0, 80, 260]} intensity={0.25} />
        
        <ClothView type={garment} pieces={pieces} body={body} stretch={stretch} showBody={showBody} showGarment={showGarment} skin={SKIN_TONES[skin]?.hex ?? SKIN_TONES[0].hex} mode={mode} showJoints={showJoints} />
        {showTape && <MeasureOverlay body={body} units={units} />}
        <ContactShadows position={[0, 0.05, 0]} scale={220} blur={2.6} opacity={parseFloat(tv['--shadow-opacity']) || 0.35} far={60} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <circleGeometry args={[70, 64]} />
          <meshStandardMaterial color={tv['--floor'] || '#e5e5ea'} />
        </mesh>
        <OrbitControls target={[0, H * 0.5, 0]} minDistance={60} maxDistance={900} enablePan makeDefault />
      </Canvas>

      <GarmentLoading />

      <div className="vp-mode material" role="radiogroup" aria-label="What dragging does in the 3D view">
        <button role="radio" aria-checked={view3dMode === 'camera'} className={view3dMode === 'camera' ? 'on' : ''} title="Camera (C): drag to orbit, pan and zoom. Nothing on the garment moves." onClick={() => set({ view3dMode: 'camera', pullMode: false })}><Icon name="eye" size={16} /><span>Camera</span></button>
        <button role="radio" aria-checked={view3dMode === 'edit'} className={view3dMode === 'edit' ? 'on' : ''} title="Edit (E): drag a design to move it, double click to edit it. Dragging empty space still orbits." onClick={() => set({ view3dMode: 'edit' })}><Icon name="select" size={16} /><span>Edit</span></button>
      </div>

      <div className="vp-top">
        <div className="vp-toolbar material" role="toolbar" aria-label="Show in 3D view">
          <Tgl on={showBody} icon="body" label="Body" onChange={(v) => set({ showBody: v })} />
          <Tgl on={showGarment} icon="garment" label="Garment" onChange={(v) => set({ showGarment: v })} />
          <Tgl on={showJoints} icon="joints" label="Joints" onChange={(v) => set({ showJoints: v })} />
          <Tgl on={showTape} icon="tape" label="Tape" onChange={(v) => set({ showTape: v })} />
          <button className={`tgl ${pullMode ? 'on' : ''}`} aria-pressed={pullMode} title={pullMode ? 'Stop pulling the cloth' : 'Pull the cloth by hand. Shift-click pins a point'} onClick={() => set(pullMode ? { pullMode: false } : { pullMode: true, view3dMode: 'edit' })}>
            <Icon name="pan" size={16} /><span>Pull</span>
          </button>
        </div>
      </div>

      <div className="vp-bottom">
        {stretch && (
          <div className="legend material">
            <div className="legend-bar" />
            <div className="legend-row">
              <span>Relaxed</span>
              <span>At limit</span>
              <span>Rip risk</span>
            </div>
            <div className="legend-peak">
              {peak.ratio < 0.15 ? (
                <>Everything has room. Loose fit, no strain.</>
              ) : (
                <>
                  {mode !== 'stand' ? 'Worst moment while ' + MODES.find((m) => m.id === mode)!.label.toLowerCase() + ': ' : ''}Tightest at the <b>{peak.where}</b>: stretching {(peak.strain * 100).toFixed(1)}%
                  {' '}({Math.round(peak.ratio * 100)}% of what {peakFabric.name.toLowerCase()} can safely take)
                  {peak.over !== undefined && peak.over > 0.005 && <>. {(peak.over * 100).toFixed(0)}% of the garment is past its safe stretch.</>}
                </>
              )}
            </div>
            <div className="legend-note">Measured from the simulated cloth{mode === 'stand' ? ', standing. Pick a movement to stress test it.' : ' through the movement.'}</div>
          </div>
        )}

        <div className="vp-bar material">
          <div className="vp-bar-group" role="group" aria-label="Movement">
            <span className="vp-bar-label"><Icon name="pose" size={16} /> Movement</span>
            <div className="move-grid">
              {MODES.map((m) => (
                <button key={m.id} className={mode === m.id ? 'on' : ''} aria-pressed={mode === m.id} onClick={() => set(m.id === 'custom' ? { mode: m.id, inspectorTab: 'body', ...(window.innerWidth <= 960 ? { drawer: true } : {}) } : { mode: m.id })}>{m.id === 'custom' ? 'Pose' : m.label}</button>
              ))}
            </div>
          </div>
          <div className="vp-bar-group status" role="status">
            <span className={`drape-dot ${draping ? 'on' : ''}`} aria-hidden="true" />
            <span className="drape-text">{draping ? simStatus || 'Simulating fabric…' : 'Draped'}</span>
            {['polo', 'shirt', 'jacket'].includes(CATALOG.find((c) => c.id === project.garment)?.family ?? '') && (
              <button className={`btn small ${project.edits?.collar === 'up' ? 'on' : ''}`} aria-pressed={project.edits?.collar === 'up'} title="Wear the collar popped up or folded down"
                onClick={() => setCollar(project.edits?.collar === 'up' ? 'down' : 'up')}>{project.edits?.collar === 'up' ? 'Collar up' : 'Collar down'}</button>
            )}
            <button className="btn small" onClick={() => set({ redrapeToken: redrapeToken + 1 })}><Icon name="refresh" size={14} /> Re-drape</button>
          </div>
        </div>
      </div>

      <BodyCard />
    </div>
    </section>
  );
}
