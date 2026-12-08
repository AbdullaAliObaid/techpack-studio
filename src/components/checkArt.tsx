// Line diagrams for the production check previews: one small picture per check choice, all drawn the same way
// (160 x 100 box, one line weight, the part the choice is about in the accent colour). Keyed `check.choice`, then `check`,
// then a plain garment as the fallback. Colours come from CSS classes (.ca-*) so light and dark mode follow the tokens.
import type { ReactNode } from 'react';

const TEE = 'M50 18L64 12Q80 22 96 12L110 18L132 34L120 46L108 40V88H52V40L40 46L28 34Z';
/** a garment with the pieces it applies to lit */
const Garment = ({ children, back }: { children?: ReactNode; back?: boolean }) => (
  <>
    <path className="l f" d={TEE} />
    {back ? <path className="l" d="M64 12Q80 17 96 12" /> : null}
    {children}
  </>
);

const Arrow = ({ x, y, len = 14, dir = 'down' }: { x: number; y: number; len?: number; dir?: 'down' | 'up' | 'right' | 'left' }) => {
  const [dx, dy] = dir === 'down' ? [0, len] : dir === 'up' ? [0, -len] : dir === 'right' ? [len, 0] : [-len, 0];
  const hx = dx ? (dx > 0 ? -3 : 3) : 3, hy = dy ? (dy > 0 ? -3 : 3) : 3;
  return <path className="l a" d={`M${x} ${y}l${dx} ${dy}${dx ? `m${hx} -3l${-hx} 3l${hx} 3` : `m-3 ${hy}l3 ${-hy}l3 ${hy}`}`} />;
};

/** a seam in cross section: two layers meeting at x */
const Cloth = ({ y, x0 = 20, x1 = 140, cls = 'l f' }: { y: number; x0?: number; x1?: number; cls?: string }) => <path className={cls} d={`M${x0} ${y}H${x1}V${y + 6}H${x0}Z`} />;

const ART: Record<string, () => ReactNode> = {
  // ---- layers behind or inside the cloth
  'interfacing.light': () => (
    <>
      <path className="l f" d="M30 80V40Q30 26 46 26H114Q130 26 130 40V80Z" />
      <path className="l a d" d="M38 74V42Q38 33 48 33H112Q122 33 122 42V74Z" />
      <path className="l" d="M56 26L80 52L104 26" />
    </>
  ),
  'interfacing.medium': () => (
    <>
      <path className="l f" d="M30 80V40Q30 26 46 26H114Q130 26 130 40V80Z" />
      <path className="l a d" d="M38 74V42Q38 33 48 33H112Q122 33 122 42V74Z" />
      <path className="l a d" d="M42 70V43Q42 37 50 37H110Q118 37 118 43V70Z" />
      <path className="l" d="M56 26L80 52L104 26" />
    </>
  ),
  'interfacing.none': () => (
    <>
      <path className="l f" d="M30 80V40Q30 26 46 26H114Q130 26 130 40V80Z" />
      <path className="l" d="M56 26L80 52L104 26" />
      <path className="l d" d="M70 62h20" />
    </>
  ),
  'knit-buttonholes.stabiliser': () => (
    <>
      <path className="l f" d="M56 10H104V92H56Z" />
      <path className="l a f2" d="M70 10H90V92H70Z" />
      {[24, 44, 64, 84].map((y) => <path key={y} className="l" d={`M74 ${y}h12`} />)}
    </>
  ),
  'knit-buttonholes.tape': () => (
    <>
      <path className="l f" d="M56 10H104V92H56Z" />
      <path className="l a" d="M66 10V92M94 10V92" />
      {[24, 44, 64, 84].map((y) => <path key={y} className="l" d={`M74 ${y}h12`} />)}
    </>
  ),
  'knit-woven.tape': () => (
    <>
      <Cloth y={40} x1={80} /><Cloth y={40} x0={80} cls="l" />
      <path className="l a f2" d="M60 34H100V40H60Z" />
      <path className="l d" d="M80 30V56" /><text className="ca-t" x="80" y="74" textAnchor="middle">Tape holds the length</text>
    </>
  ),
  'knit-woven.stabilise': () => (
    <>
      <Cloth y={40} x1={80} /><path className="l a d" d="M20 52H80" /><Cloth y={40} x0={80} cls="l" />
      <path className="l d" d="M80 30V56" /><text className="ca-t" x="80" y="74" textAnchor="middle">Knit side stabilised</text>
    </>
  ),
  'stretch-rigid.tape': () => (
    <>
      <path className="l f" d="M30 30H130V70H30Z" /><path className="l a" d="M30 36H130" />
      <path className="l a d" d="M30 30V70M130 30V70" />
      <path className="l" d="M70 30V70" />
    </>
  ),
  'stretch-rigid.elastic': () => (
    <>
      <path className="l f" d="M30 30H130V70H30Z" />
      <path className="l a" d="M30 38q8 -6 16 0t16 0t16 0t16 0t16 0t16 0" />
      <path className="l" d="M70 44V70" />
    </>
  ),
  // ---- seams and edges
  'sheer.french': () => (
    <>
      <path className="l f" d="M20 56H72V50H20Z" /><path className="l f" d="M140 56H88V50H140Z" />
      <path className="l a" d="M72 56Q80 38 88 56" /><path className="l a" d="M72 50Q80 32 88 50" />
      <path className="l d" d="M80 20V68" /><text className="ca-t" x="80" y="84" textAnchor="middle">Raw edges enclosed</text>
    </>
  ),
  'sheer.narrow': () => (
    <>
      <path className="l f" d="M20 44H110V50H20Z" /><path className="l a" d="M110 44a3 3 0 1 1 0 6" />
      <path className="l" d="M40 47H106" />
      <text className="ca-t" x="80" y="76" textAnchor="middle">Narrow rolled edge</text>
    </>
  ),
  'sheer.bound': () => (
    <>
      <path className="l f" d="M20 44H110V50H20Z" /><path className="l a f2" d="M96 40H116V54H96Z" />
      <text className="ca-t" x="80" y="76" textAnchor="middle">Bound edge</text>
    </>
  ),
  'fray-allowance.wider': () => (
    <>
      <path className="l f" d="M24 30H136V70H24Z" /><path className="l d" d="M24 54H136" /><path className="l a" d="M24 30V70" />
      <path className="l a" d="M24 78H64M24 74V82M64 74V82" /><text className="ca-t" x="80" y="94" textAnchor="middle">1.5 cm allowance</text>
    </>
  ),
  'fray-allowance.bound': () => (
    <>
      <path className="l f" d="M24 36H136V64H24Z" /><path className="l a f2" d="M18 32H40V68H18Z" />
      <path className="l d" d="M52 36V64" />
    </>
  ),
  'fray-allowance.accept': () => (
    <>
      <path className="l f" d="M24 36H136V64H24Z" />
      {[0, 1, 2, 3, 4, 5].map((i) => <path key={i} className="l a" d={`M24 ${40 + i * 4}l-5 ${i % 2 ? 1 : -1}`} />)}
    </>
  ),
  'raw-hems.stitched': () => (
    <>
      <path className="l f" d="M24 36H136V64H24Z" /><path className="l a d" d="M24 42H136" />
      <path className="l" d="M24 36V64" />
      <text className="ca-t" x="80" y="86" textAnchor="middle">Stitch 3 to 5 mm in</text>
    </>
  ),
  'raw-hems.serged': () => (
    <>
      <path className="l f" d="M24 36H136V64H24Z" />
      <path className="l a" d={`M24 36${Array.from({ length: 14 }, (_, i) => `q4 ${i % 2 ? -4 : 4} 8 0`).join('')}`} />
      <path className="l a" d="M24 64q5 -6 10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0" />
    </>
  ),
  'raw-hems.raw': () => (
    <>
      <path className="l f" d="M24 36H136V64H24Z" />
      {[0, 1, 2, 3, 4].map((i) => <path key={i} className="l a" d={`M24 ${40 + i * 5}l-6 ${i % 2 ? 2 : -2}`} />)}
    </>
  ),
  'fray-allowance': () => ART['fray-allowance.wider'](),
  // ---- labels
  'care-label.factory': () => (
    <>
      <Garment />
      <path className="l a f2" d="M104 58H114V74H104Z" /><path className="l d" d="M108 40V88" />
      <path className="l a" d="M118 58l-4 4" />
      <text className="ca-t" x="80" y="96" textAnchor="middle">Left side seam, inside</text>
    </>
  ),
  'care-label.own': () => ART['care-label.factory'](),
  'care-label': () => ART['care-label.factory'](),
  'size-label.factory': () => (
    <>
      <Garment back />
      <path className="l a f2" d="M72 15H88V24H72Z" />
      <text className="ca-t" x="80" y="96" textAnchor="middle">Centre back neck, inside</text>
    </>
  ),
  'size-label.own': () => ART['size-label.factory'](),
  'size-label': () => ART['size-label.factory'](),
  'care-fibres.all': () => (
    <>
      <path className="l a f2" d="M50 12H110V84H50Z" />
      {[26, 38, 50, 62].map((y) => <path key={y} className="l" d={`M58 ${y}h${y % 24 ? 30 : 38}M100 ${y}h2`} />)}
      <circle className="l" cx="62" cy="74" r="4" /><path className="l" d="M74 74H96" />
    </>
  ),
  'care-fibres.shell': () => (
    <>
      <path className="l a f2" d="M50 12H110V84H50Z" />
      {[26, 38].map((y) => <path key={y} className="l" d={`M58 ${y}h38`} />)}
      <circle className="l" cx="62" cy="62" r="4" /><path className="l" d="M74 62H96" />
    </>
  ),
  // ---- hardware and stitching
  'hardware-light.fuse': () => (
    <>
      <Cloth y={42} /><path className="l a f2" d="M54 48H106V54H54Z" />
      <circle className="l f2" cx="80" cy="38" r="7" /><path className="l" d="M80 45V54" />
      <text className="ca-t" x="80" y="78" textAnchor="middle">Fused backing</text>
    </>
  ),
  'hardware-light.washer': () => (
    <>
      <Cloth y={42} /><path className="l a f2" d="M66 48H94V52H66Z" />
      <circle className="l f2" cx="80" cy="38" r="7" /><path className="l" d="M80 45V52" />
      <text className="ca-t" x="80" y="78" textAnchor="middle">Backing washer</text>
    </>
  ),
  'hardware-layers.post': () => (
    <>
      <Cloth y={36} /><Cloth y={42} /><Cloth y={48} /><Cloth y={54} />
      <circle className="l f2" cx="80" cy="28" r="7" /><path className="l a" d="M80 34V66" /><path className="l a" d="M74 66H86" />
      <text className="ca-t" x="80" y="86" textAnchor="middle">Longer post</text>
    </>
  ),
  'hardware-layers.punch': () => (
    <>
      <Cloth y={36} /><Cloth y={42} /><Cloth y={48} /><Cloth y={54} />
      <path className="l a d" d="M74 30V62M86 30V62" /><circle className="l f2" cx="80" cy="26" r="6" />
      <text className="ca-t" x="80" y="86" textAnchor="middle">Pre-punched hole</text>
    </>
  ),
  'distress-holes.bartack': () => (
    <>
      <path className="l f" d="M30 24H130V76H30Z" /><path className="l d" d="M50 50H110" />
      {[46, 54].map((y) => [50, 110].map((x) => <path key={x + '' + y} className="l a" d={`M${x - 4} ${y}h8`} />))}
      <path className="l a" d="M46 46V54M54 46V54M106 46V54M114 46V54" />
    </>
  ),
  'distress-holes.backing': () => (
    <>
      <path className="l f" d="M30 24H130V76H30Z" /><path className="l a f2" d="M58 36H102V64H58Z" />
      <path className="l" d="M70 50H90" /><text className="ca-t" x="80" y="92" textAnchor="middle">Backing behind the hole</text>
    </>
  ),
  'distress-holes.free': () => (
    <>
      <path className="l f" d="M30 24H130V76H30Z" /><path className="l a" d="M64 50q8 -10 16 0t16 0" />
    </>
  ),
  'embroidery-stretch.cutaway': () => (
    <>
      <Cloth y={40} /><path className="l a f2" d="M40 48H120V54H40Z" />
      <path className="l" d="M56 36l6 8l6 -8l6 8l6 -8l6 8" /><text className="ca-t" x="80" y="76" textAnchor="middle">Cut away backing</text>
    </>
  ),
  'embroidery-stretch.light': () => (
    <>
      <Cloth y={40} /><path className="l a d" d="M56 36l12 8m4 -8l12 8m4 -8l12 8" />
      <text className="ca-t" x="80" y="76" textAnchor="middle">Light stitch density</text>
    </>
  ),
  'thread-spec.graded': () => (
    <>
      <path className="l f" d="M36 30H64V70H36Z" /><path className="l a" d="M36 40H64M36 60H64" />
      <path className="l a" d="M110 24V74L106 80H114L110 74" /><path className="l" d="M96 44H124" />
    </>
  ),
  'thread-spec.sample': () => (
    <>
      <path className="l f" d="M30 30H100V70H30Z" /><path className="l a d" d="M38 40H92M38 50H92M38 60H92" />
      <path className="l a" d="M112 52l6 6l12 -14" />
    </>
  ),
  // ---- layout and direction
  'nap.oneway': () => (
    <>
      <path className="l f" d="M24 20H70V80H24Z" /><path className="l f" d="M90 20H136V80H90Z" />
      <Arrow x={47} y={32} len={36} /><Arrow x={113} y={32} len={36} />
    </>
  ),
  'nap.either': () => (
    <>
      <path className="l f" d="M24 20H70V80H24Z" /><path className="l f" d="M90 20H136V80H90Z" />
      <Arrow x={47} y={32} len={36} /><Arrow x={113} y={68} len={36} dir="up" />
    </>
  ),
  'pile.down': () => (
    <>
      <path className="l f" d="M40 14H120V86H40Z" />
      {[0, 1, 2].map((i) => <Arrow key={i} x={60 + i * 20} y={26} len={48} />)}
      <text className="ca-t" x="80" y="98" textAnchor="middle">Pile runs down</text>
    </>
  ),
  'pile.up': () => (
    <>
      <path className="l f" d="M40 14H120V86H40Z" />
      {[0, 1, 2].map((i) => <Arrow key={i} x={60 + i * 20} y={74} len={48} dir="up" />)}
      <text className="ca-t" x="80" y="98" textAnchor="middle">Pile runs up</text>
    </>
  ),
  'pattern-match.key': () => (
    <>
      <path className="l f" d="M26 24H78V76H26Z" /><path className="l f" d="M82 24H134V76H82Z" />
      {[34, 46, 58, 70].map((y) => <path key={y} className="l a" d={`M26 ${y}H134`} />)}
      <path className="l d" d="M80 18V82" />
    </>
  ),
  'pattern-match.all': () => ART['pattern-match.key'](),
  'pattern-match.none': () => (
    <>
      <path className="l f" d="M26 24H78V76H26Z" /><path className="l f" d="M82 24H134V76H82Z" />
      {[34, 46, 58, 70].map((y) => <path key={y} className="l a" d={`M26 ${y}H78M82 ${y + 5}H134`} />)}
      <path className="l d" d="M80 18V82" />
    </>
  ),
  // ---- printing, wash and dye
  'print-over.before': () => (
    <>
      <path className="l f" d="M24 24H70V76H24Z" /><path className="l f" d="M90 24H136V76H90Z" />
      <circle className="l a f2" cx="47" cy="50" r="12" /><circle className="l a f2" cx="113" cy="50" r="12" />
      <text className="ca-t" x="80" y="94" textAnchor="middle">Printed flat, then sewn</text>
    </>
  ),
  'print-over.after': () => (
    <>
      <path className="l f" d="M24 24H136V76H24Z" /><path className="l d" d="M80 24V76" />
      <circle className="l a f2" cx="80" cy="50" r="14" />
      <text className="ca-t" x="80" y="94" textAnchor="middle">Printed on the made garment</text>
    </>
  ),
  'print-over.under': () => (
    <>
      <path className="l f" d="M24 24H136V76H24Z" /><circle className="l a f2" cx="62" cy="46" r="12" />
      <path className="l f2" d="M76 36H122V70H76Z" /><path className="l" d="M76 36H122V70H76Z" />
      <text className="ca-t" x="80" y="94" textAnchor="middle">Print cut away under the pocket</text>
    </>
  ),
  'wash-trims.after': () => (
    <>
      <path className="l f" d="M16 34H52V66H16Z" /><path className="l a" d="M64 50H80M76 44l6 6l-6 6" />
      <path className="l f" d="M92 34H128V66H92Z" /><circle className="l a f2" cx="110" cy="50" r="7" />
      <text className="ca-t" x="80" y="88" textAnchor="middle">Wash first, add trims after</text>
    </>
  ),
  'wash-trims.tested': () => (
    <>
      <path className="l f" d="M30 30H80V70H30Z" /><circle className="l a f2" cx="55" cy="50" r="8" />
      <path className="l" d="M96 56q4 -10 8 0t8 0t8 0" /><path className="l a" d="M96 66q4 -10 8 0t8 0t8 0" />
    </>
  ),
  'leather-wash.prewash': () => (
    <>
      <path className="l f" d="M14 34H42V66H14Z" /><path className="l a" d="M48 50H60M56 46l4 4l-4 4" />
      <path className="l" d="M68 56q4 -10 8 0t8 0" /><path className="l a" d="M90 50H102M98 46l4 4l-4 4" />
      <path className="l f" d="M108 34H146V66H108Z" /><path className="l d" d="M127 34V66" />
    </>
  ),
  'leather-wash.garment': () => (
    <>
      <path className="l f" d="M44 28H116V72H44Z" /><path className="l d" d="M80 28V72" />
      <path className="l a" d="M56 62q4 -10 8 0t8 0t8 0t8 0" />
    </>
  ),
  'leather-wash.none': () => (
    <>
      <path className="l f" d="M44 28H116V72H44Z" /><path className="l d" d="M80 28V72" />
      <path className="l a" d="M60 40l40 24M100 40L60 64" />
    </>
  ),
  'bleach-noncotton.protect': () => (
    <>
      <path className="l f" d="M30 26H80V74H30Z" /><path className="l a f2" d="M80 26H130V74H80Z" />
      <path className="l" d="M80 20V80" /><text className="ca-t" x="55" y="52" textAnchor="middle">Masked</text>
    </>
  ),
  'bleach-noncotton.swatch': () => (
    <>
      <path className="l f" d="M44 30H116V70H44Z" /><path className="l a f2" d="M62 42H98V58H62Z" />
    </>
  ),
  'dye-method.piece': () => (
    <>
      <path className="l a f2" d="M30 30H80V70H30Z" /><path className="l" d="M96 36H130M96 50H130M96 64H130" />
      <text className="ca-t" x="80" y="90" textAnchor="middle">Cloth dyed before cutting</text>
    </>
  ),
  'dye-method.garment': () => (
    <>
      <Garment><path className="l a" d="M52 60q7 -8 14 0t14 0t14 0t14 0" /></Garment>
    </>
  ),
  'colour-bleed.test': () => (
    <>
      <path className="l f" d="M24 30H72V70H24Z" /><path className="l a f2" d="M72 30H120V70H72Z" />
      <path className="l a" d="M130 40l6 8l10 -14" />
    </>
  ),
  'colour-bleed.prewash': () => (
    <>
      <path className="l a f2" d="M30 30H80V70H30Z" /><path className="l" d="M96 40q4 -8 8 0t8 0t8 0M96 56q4 -8 8 0t8 0t8 0" />
    </>
  ),
  'colour-bleed.care': () => (
    <>
      <path className="l a f2" d="M50 12H110V84H50Z" /><circle className="l" cx="64" cy="30" r="5" /><path className="l" d="M76 30H98M58 48H100M58 60H92" />
    </>
  ),
  'band-method.asis': () => (
    <>
      <Garment><path className="l a f2" d="M52 46H108V58H52Z" /></Garment>
    </>
  ),
  'band-method.strike': () => (
    <>
      <path className="l f" d="M30 30H100V70H30Z" /><path className="l a f2" d="M30 44H100V56H30Z" />
      <path className="l a" d="M112 52l6 6l12 -14" />
    </>
  ),
  'applique-fibre.prewash': () => (
    <>
      <path className="l f" d="M30 26H130V74H30Z" /><circle className="l a f2" cx="80" cy="50" r="14" /><path className="l" d="M62 44q4 -6 8 0M90 56q4 -6 8 0" />
    </>
  ),
  'applique-fibre.after': () => ART['wash-trims.after'](),
  'applique-fibre.test': () => ART['colour-bleed.test'](),
};

/** plain garment with a marker: used when a choice has no picture of its own */
const Fallback = ({ hit }: { hit: boolean }) => (
  <>
    <Garment />
    {hit ? <circle className="l a f2" cx="80" cy="56" r="14" /> : null}
  </>
);

/** the diagram for one choice of one check (falls back to the check, then to a plain garment) */
export function CheckArt({ checkId, choiceId, where }: { checkId: string; choiceId?: string; where?: boolean }) {
  const draw = (choiceId && ART[`${checkId}.${choiceId}`]) || ART[checkId];
  return (
    <svg className="ca" viewBox="0 0 160 100" role="img" aria-hidden="true" focusable="false">
      {draw ? draw() : <Fallback hit={!!where} />}
    </svg>
  );
}

export const hasCheckArt = (checkId: string, choiceId?: string) => !!(ART[`${checkId}.${choiceId}`] || ART[checkId]);
