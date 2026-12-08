// Production checks: things a factory must be told that the pattern alone cannot say. Each check appears only when it
// applies to the project (pieces, fabrics, attachments, finish, bands, edge trims). A check that needs a decision has
// choices; the answer is stored in Edits.checkChoices (the leather wash sequence keeps its own field, Edits.washSequence).
import type { Piece } from '../data/presets';
import type { Attachment, Edits, WashSequence } from '../data/edits';
import { fabricById, fabricHex } from '../data/fabrics';
import { WASH_KINDS } from '../data/finish';

export interface CheckChoice { id: string; label: string; text: string }
export interface ProductionCheck {
  id: string;
  title: string;
  /** the question the factory needs answered */
  text: string;
  /** why it matters, in plain words */
  why: string;
  /** pieces and trims it applies to */
  where: string[];
  /** confirm: the factory needs an answer (counts as a notice). advice: a good idea, never blocks or nags */
  level: 'confirm' | 'advice';
  choices: CheckChoice[];
  resolved: boolean;
  /** the choice made */
  choice?: string;
  /** full sentence of the decision, printed in the tech pack */
  answer?: string;
}

/** genuine leathers: they cannot go through standard industrial denim or garment washes */
const GENUINE_LEATHER = new Set(['leather', 'suede']);
/** cotton and denim cloths that are normally washed (rinse, enzyme, stone, garment dye) */
const WASHED_COTTON = new Set(['denim', 'stretch-denim', 'selvedge-denim', 'raw-denim', 'white-denim', 'black-denim', 'canvas', 'duck', 'poplin', 'oxford', 'chambray', 'shirting-twill', 'flannel', 'seersucker', 'voile', 'jersey', 'rib', 'slub-jersey', 'pique', 'interlock', 'french-terry', 'fleece', 'waffle', 'corduroy', 'moleskin', 'waxed-cotton']);
const NON_COTTON = new Set(['wool', 'poly', 'spandex', 'satin', 'silk-crepe', 'velvet', 'mesh', 'nylon-taffeta', 'ripstop', 'softshell', 'tech-stretch', 'melton', 'tweed', 'faux-leather', 'leather', 'suede']);
const FIBRE: Record<string, string> = { wool: 'wool', melton: 'wool', tweed: 'wool', poly: 'synthetic', spandex: 'synthetic', satin: 'synthetic', mesh: 'synthetic', 'nylon-taffeta': 'synthetic', ripstop: 'synthetic', softshell: 'synthetic', 'tech-stretch': 'synthetic', 'faux-leather': 'synthetic', 'silk-crepe': 'silk', leather: 'leather', suede: 'leather', velvet: 'velvet' };
const fibreOf = (id: string) => FIBRE[id] ?? 'cotton or linen';
const PILE = new Set(['velvet', 'corduroy']);
const NAP = new Set(['suede', 'fleece', 'flannel', 'moleskin', 'melton']);
const SHEER = new Set(['voile', 'mesh']);
const FRAYS = new Set(['linen', 'voile', 'satin', 'silk-crepe', 'tweed', 'gabardine', 'ripstop', 'nylon-taffeta']);
const MATCHING = new Set(['stripe', 'pinstripe', 'breton', 'awning', 'gingham', 'check', 'plaid', 'tartan', 'windowpane', 'houndstooth', 'herringbone', 'chevron', 'grid']);
const DIRECTIONAL = new Set(['floral', 'paisley', 'animal', 'camo', 'geo', 'star', 'custom', 'chevron', 'herringbone']);
const INSIDE = new Set(['facing', 'pocketFacing', 'pocketBag', 'flyFacing', 'flyShield']);
const KNIT_TRIMS = new Set(['neckband', 'cuff', 'strap', 'waistband', 'rib', 'hem-band', 'collar']);
const METAL_TYPES = new Set(['rivet', 'eyelet', 'stud', 'snap', 'button', 'zipper']);

export const WASH_SEQUENCE_TEXT: Record<WashSequence, string> = {
  prewash: 'Fabric panels are washed before the leather is sewn on. No wash after the leather is attached.',
  garment: 'Garment is washed with the leather attached. Leather must be certified wash resistant for the named wash.',
  none: 'No wash: fabric is used as delivered (raw), so nothing to wash around the leather.',
};

const C = (id: string, label: string, text: string): CheckChoice => ({ id, label, text });
const uniq = (a: string[]) => [...new Set(a)];
const lum = (hex: string) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

/** Things the factory must be told that the pattern alone cannot say. Only the checks that apply to this project. */
export function productionChecks(pieces: Piece[], edits?: Edits): ProductionCheck[] {
  const out: ProductionCheck[] = [];
  const att = edits?.attachments ?? [];
  const pid = (id: string) => pieces.find((p) => p.id === id);
  const pname = (id: string) => pid(id)?.name ?? 'a piece';
  const fab = (id: string) => fabricById(id);
  const isKnit = (id: string) => fab(id).category === 'knits';
  const hostFab = (a: Attachment) => pid(a.pieceId)?.fabric.id;
  const trimName = (a: Attachment) => `${a.name || a.kind} on ${pname(a.pieceId)}`;
  const cloth = (a: Attachment) => ['pocket', 'patch', 'applique', 'strap', 'label'].includes(a.kind) && !a.builtin;
  // plastic (black or white finish) buttons and snaps are not metal
  const metal = (a: Attachment) => a.kind === 'hardware' && !a.buttonhole && a.hardware && METAL_TYPES.has(a.hardware.type) && !(a.hardware.type !== 'rivet' && (a.hardware.finish === 'black' || a.hardware.finish === 'white'));
  // standard: the usual factory answer when the check only comes from how the style is built (a polo's knit placket
  // buttonholes), so a fresh project never opens with questions; the person can still change it
  const add = (c: Omit<ProductionCheck, 'resolved' | 'choice' | 'answer' | 'level'> & { level?: 'confirm' | 'advice' }, valueOverride?: string, standard?: string) => {
    const v = valueOverride ?? edits?.checkChoices?.[c.id] ?? standard;
    const ch = c.choices.find((x) => x.id === v);
    out.push({ level: 'confirm', ...c, resolved: !!ch, ...(ch ? { choice: ch.id, answer: ch.text + (v === standard && !edits?.checkChoices?.[c.id] && valueOverride === undefined ? ' (standard for this style)' : '') } : {}) });
  };

  const ids: string[] = [];
  for (const p of pieces) { ids.push(p.fabric.id); const inner = edits?.insideFabric?.[p.id]; if (inner) ids.push(inner.id); }
  for (const a of att) { if (a.fabric?.id) ids.push(a.fabric.id); if (a.lining?.id) ids.push(a.lining.id); }

  // ---- leather with washable cotton or denim ----
  const leather = uniq(ids.filter((id) => GENUINE_LEATHER.has(id)));
  const cotton = uniq(ids.filter((id) => WASHED_COTTON.has(id)));
  if (leather.length && cotton.length) {
    const denim = cotton.some((id) => id.includes('denim'));
    const ws = edits?.washSequence;
    const hostsL = [...pieces.filter((p) => GENUINE_LEATHER.has(p.fabric.id)).map((p) => p.name), ...att.filter((a) => GENUINE_LEATHER.has(a.fabric?.id ?? '') || GENUINE_LEATHER.has(a.lining?.id ?? '')).map(trimName)];
    out.push({
      id: 'leather-wash', level: 'confirm',
      title: `${denim ? 'Denim' : 'Cotton'} with genuine leather: wash sequence`,
      text: `This garment mixes ${denim ? 'denim or cotton' : 'cotton'} with genuine leather. Say whether the fabric panels are pre-washed before the leather is sewn on, as leather cannot go through standard industrial denim washes.`,
      why: 'Leather shrinks, stiffens and loses colour in a normal industrial wash. Cotton and denim shrink and fade in it. They cannot always be washed together.',
      where: hostsL,
      choices: [C('prewash', 'Panels washed first', WASH_SEQUENCE_TEXT.prewash), C('garment', 'Washed with the leather', WASH_SEQUENCE_TEXT.garment), C('none', 'No wash', WASH_SEQUENCE_TEXT.none)],
      resolved: !!ws, ...(ws ? { choice: ws, answer: WASH_SEQUENCE_TEXT[ws] } : {}),
    });
  }

  // ---- wash and finish ----
  const fin = edits?.finish;
  const washPreset = !!fin && fin.preset !== 'none';
  const strokes = (fin?.pieces ?? []).flatMap((p) => p.strokes.map((s) => ({ ...s, pieceId: p.pieceId })));
  const washed = washPreset || strokes.some((s) => (WASH_KINDS as string[]).includes(s.k));
  if (washed) {
    const risky = att.filter((a) => !a.afterWash && !a.buttonhole && (a.kind === 'print' || a.kind === 'embroidery' || metal(a) || (a.kind === 'label' && a.label?.type === 'leather')));
    if (risky.length) add({
      id: 'wash-trims', title: 'Prints, embroidery and metal trims in the wash',
      text: 'The garment is washed or acid, stone or enzyme finished. Say whether these go on after the wash or go through it.',
      why: 'Metal trims can rust and stain the cloth, prints crack or bleed, embroidery thread can shrink or run and leather tags stiffen in a wash.',
      where: risky.map(trimName),
      choices: [C('after', 'Add after the wash', 'Prints, embroidery, metal trims and leather tags are added after the wash.'), C('tested', 'Wash with the garment', 'These go through the wash. The factory supplies rust proof trims and wash tested inks and thread, and shows a wash sample before bulk.')],
    });
    const harsh = strokes.some((s) => ['bleach', 'acid', 'splatter'].includes(s.k));
    if (harsh) {
      const bad = pieces.filter((p) => NON_COTTON.has(p.fabric.id));
      const trims = att.filter((a) => !a.afterWash && (a.kind === 'label' || a.kind === 'strap' || a.kind === 'applique') && a.fabric?.id && NON_COTTON.has(a.fabric.id));
      if (bad.length || trims.length) add({
        id: 'bleach-noncotton', title: 'Bleach or acid wash on other fibres',
        text: 'Bleach or acid wash is planned. Some cloth or trims are not cotton. Say how they are protected.',
        why: 'Bleach and acid eat wool, silk and leather, yellow polyester and nylon, and strip dyed tapes and trims, so they come out blotchy or weak.',
        where: [...bad.map((p) => p.name), ...trims.map(trimName)],
        choices: [C('protect', 'Keep them out of it', 'Bleach and acid are used on cotton and denim only. Other fibres and dyed trims are masked or added after the wash.'), C('swatch', 'Swatch test first', 'The factory tests the process on each other fibre and dyed trim. Bulk only after the test is approved.')],
      });
    }
    if (washPreset && fin?.preset === 'vintage') {
      const contrast = (edits?.edgeTrims ?? []).filter((t) => t.method === 'thread');
      if (contrast.length) add({
        id: 'dye-method', title: 'Garment dye or piece dye with contrast stitching',
        text: 'The vintage wash adds an overdye tint and the garment has contrast thread. Say when the dye goes on.',
        why: 'Cotton thread takes up dye with the cloth, and polyester thread does not. A garment dyed after sewing can lose the contrast or show it in a different tone.',
        where: contrast.map((t) => `${t.name ?? 'Contrast thread'} on ${pname(t.edge.pieceId)}`),
        choices: [C('piece', 'Piece dyed', 'Cloth is dyed before cutting, so contrast thread keeps its own colour.'), C('garment', 'Garment dyed', 'Garment is dyed after sewing. Contrast thread is dye resistant polyester, or accepted as tone on tone.')],
      });
    }
  }

  // ---- colours that may bleed ----
  const vis = pieces.filter((p) => !INSIDE.has(p.role));
  const shades = vis.filter((p) => !GENUINE_LEATHER.has(p.fabric.id) && p.fabric.id !== 'faux-leather' && p.role !== 'strap').map((p) => ({ p, l: lum(fabricHex(p.fabric)) }));
  const dark = shades.filter((s) => s.l < 0.28), light = shades.filter((s) => s.l > 0.72);
  if (dark.length && light.length) add({
    id: 'colour-bleed', title: 'Dark and light colours sewn together',
    text: 'Dark and light cloth meet in this garment. Say how colour running is controlled.',
    why: 'Deep dyes, especially indigo, black, navy and red, can bleed onto light cloth in the first washes and stain it for good.',
    where: [...dark.map((s) => `${s.p.name} (dark)`), ...light.map((s) => `${s.p.name} (light)`)],
    choices: [C('test', 'Colour fastness test', 'A colour fastness to washing test (grade 4 or better) is passed on the dark cloth before bulk.'), C('prewash', 'Pre-wash dark cloth', 'Dark cloth is washed until it runs clear before cutting.'), C('care', 'Care label warning', 'No change to the cloth. The care label says to wash dark and light separately.')],
  });

  // ---- knit against woven, stretch against rigid ----
  // rib trims and elastic straps are meant to stretch against a woven body: that is normal construction
  const knitP = vis.filter((p) => isKnit(p.fabric.id) && !KNIT_TRIMS.has(p.role));
  const wovenP = vis.filter((p) => !isKnit(p.fabric.id) && fab(p.fabric.id).stretch < 0.1 && !GENUINE_LEATHER.has(p.fabric.id));
  if (knitP.length && wovenP.length) add({
    id: 'knit-woven', title: 'Knit sewn to woven cloth',
    text: 'Stretch knit pieces are sewn to rigid woven pieces. Say how the stretch difference is handled.',
    why: 'The knit stretches and the woven does not, so seams ripple, pucker or burst, and the woven side pulls out of shape.',
    where: [...knitP.map((p) => `${p.name} (knit)`), ...wovenP.map((p) => `${p.name} (woven)`)],
    choices: [C('tape', 'Stay tape on the woven side', 'Stay tape or twill tape is sewn into the seam on the woven side to hold its length.'), C('stabilise', 'Stabilise the knit', 'The knit edge is fused with a light stretch stabiliser, and the seam is eased.')],
  });
  const stretchHosts = att.filter((a) => metal(a) && a.hardware?.type === 'zipper' && hostFab(a) && fab(hostFab(a)!).stretch >= 0.15);
  const bandStretch = vis.filter((p) => ['waistband', 'cuff', 'neckband'].includes(p.role) && fab(p.fabric.id).stretch < 0.06 && pieces.some((q) => q !== p && fab(q.fabric.id).stretch >= 0.15));
  if (stretchHosts.length || bandStretch.length) add({
    id: 'stretch-rigid', title: 'Stretch fabric with rigid zips or bands',
    text: 'A stretch cloth carries a zip or a band that does not stretch. Say how the opening is kept from rippling.',
    why: 'A rigid zip or band fixes the length of a stretchy edge. The cloth around it waves or the zip cups open when worn.',
    where: [...stretchHosts.map(trimName), ...bandStretch.map((p) => `${p.name} (rigid band)`)],
    choices: [C('tape', 'Taped seam', 'Zip and band seams are stabilised with tape so the edge keeps its length.'), C('elastic', 'Use a stretch band or zip', 'The band is made from a cloth that stretches with the garment. Zips are stretch tape.')],
  });

  // ---- thread and needle ----
  const heavy = vis.filter((p) => fab(p.fabric.id).weight === 'Heavy' || fab(p.fabric.id).gsm >= 300);
  const lightP = vis.filter((p) => fab(p.fabric.id).gsm < 180);
  const thin = (edits?.edgeTrims ?? []).filter((t) => t.method === 'thread' && (t.tex ?? 45) < 45 && heavy.some((p) => p.id === t.edge.pieceId));
  if (thin.length || (heavy.length && lightP.length)) add({
    id: 'thread-spec', title: 'Thread and needle for heavy cloth',
    text: 'Heavy cloth needs a heavier thread and needle than the light cloth on this garment. Say what to use.',
    why: 'Fine thread snaps in thick seams and a small needle skips stitches or breaks. A heavy thread on light cloth puckers it.',
    where: thin.length ? thin.map((t) => `${t.name ?? 'Thread'} on ${pname(t.edge.pieceId)}`) : [...heavy.map((p) => `${p.name} (heavy)`), ...lightP.map((p) => `${p.name} (light)`)],
    choices: [C('graded', 'Graded by cloth', 'Heavy cloth: Tex 40 thread to sew, Tex 70 to topstitch, needle 100 to 110. Light cloth: Tex 27 thread, needle 70 to 80.'), C('sample', 'Sample decides', 'The factory sews a sample, and proposes thread and needle for each cloth for approval.')],
  });

  // ---- interfacing (advice) ----
  const fuse = pieces.filter((p) => ['collar', 'placket', 'waistband', 'cuff'].includes(p.role) && !isKnit(p.fabric.id) && fab(p.fabric.id).weight !== 'Heavy' && !GENUINE_LEATHER.has(p.fabric.id));
  if (fuse.length) add({
    id: 'interfacing', level: 'advice', title: 'Interfacing and fusing',
    text: 'Collars, plackets, cuffs and waistbands need a stiffener. Say which.',
    why: 'Without interfacing these parts go limp, curl at the edges and do not hold a crisp shape after washing.',
    where: fuse.map((p) => p.name),
    choices: [C('light', 'Light fusible', 'Light weight fusible interfacing, woven or knit, on the wrong side of these pieces.'), C('medium', 'Medium fusible', 'Medium weight fusible interfacing, for a firmer collar, cuff and waistband.'), C('none', 'None needed', 'No interfacing. The cloth is stiff enough on its own.')],
  });

  // ---- nap, pile, directional prints ----
  const piled = pieces.filter((p) => PILE.has(p.fabric.id));
  if (piled.length) add({
    id: 'pile', title: 'Pile cloth: direction and pressing',
    text: 'Velvet or corduroy has a pile. Say which way it runs and how it is pressed.',
    why: 'Pile looks darker or lighter depending on the direction. Pieces cut the wrong way show as a different colour, and pressing flat crushes the pile.',
    where: piled.map((p) => p.name),
    choices: [C('down', 'Pile runs down', 'All pieces cut with the pile running down, one way layout. Press on a needle board or pile fabric, never flat.'), C('up', 'Pile runs up', 'All pieces cut with the pile running up for a richer colour, one way layout. Press on a needle board or pile fabric.')],
  });
  const napped = pieces.filter((p) => NAP.has(p.fabric.id) || (p.fabric.pattern && DIRECTIONAL.has(p.fabric.pattern.id) && p.fabric.pattern.id !== 'solid'));
  if (napped.length) add({
    id: 'nap', title: 'One way layout',
    text: 'The cloth has a nap or a print that has a top and a bottom. Say how the pieces are cut.',
    why: 'If pieces are cut in different directions the shade or the print runs upside down from one piece to the next.',
    where: napped.map((p) => p.name),
    choices: [C('oneway', 'One way layout', 'All pieces are cut in one direction (one way layout). Allow extra fabric for it.'), C('either', 'Either way is fine', 'The cloth looks the same in either direction. Pieces can be turned to save fabric.')],
  });

  // ---- stripes and checks match ----
  const patterned = pieces.filter((p) => p.fabric.pattern && MATCHING.has(p.fabric.pattern.id));
  if (patterned.length >= 1 && pieces.length > 1) add({
    id: 'pattern-match', title: 'Matching stripes and checks at seams',
    text: 'The cloth has stripes or checks. Say which seams must line up.',
    why: 'Stripes and checks that do not meet at the seams are the first thing a customer notices. Matching takes extra cloth and cutting care.',
    where: patterned.map((p) => p.name),
    choices: [C('key', 'Match the main seams', 'Match stripes or checks at centre front, side seams, sleeve to body and pockets. Allow 15 to 20 percent extra cloth.'), C('all', 'Match every seam', 'Match at every seam and trim, cut each piece individually. Allow 25 percent extra cloth.'), C('none', 'No matching', 'No matching at seams. Pieces are cut for economy.')],
  });

  // ---- sheer, fray ----
  const sheer = pieces.filter((p) => SHEER.has(p.fabric.id));
  if (sheer.length) add({
    id: 'sheer', title: 'Sheer cloth seams',
    text: 'The cloth is sheer. Say how the seams are finished.',
    why: 'Overlocked edges and wide allowances show through sheer cloth as dark lines.',
    where: sheer.map((p) => p.name),
    choices: [C('french', 'French seams', 'French seams (the raw edges are enclosed) on all seams, no overlock.'), C('narrow', 'Narrow rolled edge', 'Narrow overlock or rolled edge, 6 mm allowance, in matching thread.'), C('bound', 'Bound seams', 'Seams bound with a self fabric strip.')],
  });
  const frays = pieces.filter((p) => FRAYS.has(p.fabric.id));
  if (frays.length) add({
    id: 'fray-allowance', title: 'Seam allowance on fraying cloth',
    text: 'This cloth frays easily and seams are 1 cm. Say how the seams are secured.',
    why: 'Fraying cloth pulls out of a narrow seam allowance after wear and wash, and the seam opens.',
    where: frays.map((p) => p.name),
    choices: [C('wider', 'Wider allowance', 'Seam allowance is 1.5 cm on these pieces, edges overlocked.'), C('bound', 'Finished edges', 'Allowance stays 1 cm. Edges are overlocked tightly, or bound.'), C('accept', 'Keep 1 cm', 'Seam allowance stays 1 cm as drafted.')],
  });

  // ---- buttonholes on knit ----
  const holes = att.filter((a) => a.buttonhole && hostFab(a) && isKnit(hostFab(a)!));
  if (holes.length) add({
    id: 'knit-buttonholes', title: 'Buttonholes in knit cloth',
    text: 'Buttonholes are cut into knit cloth. Say how the hole is stabilised.',
    why: 'Knit stretches and curls, so an unsupported buttonhole gapes, stretches out and loses the button.',
    where: uniq(holes.map(trimName)),
    choices: [C('stabiliser', 'Fusible stabiliser', 'A fusible stabiliser or woven tape backs the placket where buttonholes go.'), C('tape', 'Placket tape', 'A tape is sewn along the placket under the buttonholes, and the holes are bar tacked.')],
  }, undefined, holes.every((a) => a.builtin) ? 'stabiliser' : undefined);

  // ---- hardware ----
  const lightHw = att.filter((a) => metal(a) && a.hardware!.type !== 'zipper' && hostFab(a) && fab(hostFab(a)!).gsm < 200);
  if (lightHw.length) add({
    id: 'hardware-light', title: 'Heavy hardware on light cloth',
    text: 'Metal trims are fixed to a light cloth. Say how the cloth is reinforced.',
    why: 'Rivets, snaps and studs tear out of thin cloth, and the weight pulls the cloth out of shape.',
    where: lightHw.map(trimName),
    choices: [C('fuse', 'Fused backing', 'A fusible interfacing patch or twill tape is placed behind each trim.'), C('washer', 'Backing washer', 'A backing washer or a second layer of cloth is placed behind each trim.')],
  });
  const thick = att.filter((a) => metal(a) && ['rivet', 'snap', 'stud', 'eyelet'].includes(a.hardware!.type) && hostFab(a) && fab(hostFab(a)!).weight === 'Heavy' &&
    att.some((b) => b !== a && b.pieceId === a.pieceId && cloth(b) && Math.hypot(a.x - b.x, a.y - b.y) < Math.max(b.w, b.h) / 2));
  if (thick.length) add({
    id: 'hardware-layers', title: 'Rivets and snaps through thick layers',
    text: 'These trims go through heavy cloth and a sewn on pocket, patch or strap. Say how many layers the machine must set through.',
    why: 'Too many layers and a short post stops the rivet closing, or a heavy machine is needed. The trim then loosens or cuts the cloth.',
    where: thick.map(trimName),
    choices: [C('post', 'Longer post', 'The factory uses a longer post or cap and confirms its machine sets it through all layers.'), C('punch', 'Pre-punched hole', 'The hole is punched first, then the trim is set. Confirm on a sample.')],
  });

  // ---- prints and embroidery ----
  const art = att.filter((a) => (a.kind === 'print' || a.kind === 'embroidery') && !a.block);
  const over = art.filter((a) => (a.order ?? 'over') === 'over' && att.some((b) => b !== a && b.pieceId === a.pieceId && ['pocket', 'patch', 'label'].includes(b.kind) && !b.builtin && Math.hypot(a.x - b.x, a.y - b.y) < (Math.max(a.w, a.h) + Math.max(b.w, b.h)) / 2));
  if (over.length) add({
    id: 'print-over', title: 'Prints over pockets and seams',
    text: 'Artwork runs across a pocket or patch. Say when it is printed.',
    why: 'Printed on the flat panel it breaks at the pocket edge. Printed on the sewn garment it needs a special rig and is harder to line up.',
    where: over.map(trimName),
    choices: [C('before', 'Print before sewing', 'Artwork is printed on the flat panel before it is sewn. Pocket and seam edges interrupt it.'), C('after', 'Print after sewing', 'Artwork is printed on the finished garment so it runs across the pocket or patch. The factory confirms it has a rig for it.'), C('under', 'Under the pocket', 'Artwork is placed first and the pocket covers it.')],
  });
  const emb = art.filter((a) => a.kind === 'embroidery' && hostFab(a) && (isKnit(hostFab(a)!) || fab(hostFab(a)!).stretch >= 0.15));
  if (emb.length) add({
    id: 'embroidery-stretch', title: 'Embroidery on stretch cloth',
    text: 'Embroidery is stitched onto stretch cloth. Say what backs it.',
    why: 'Dense stitching on stretch cloth puckers it, and the embroidery stops the cloth from stretching under it.',
    where: emb.map(trimName),
    choices: [C('cutaway', 'Cut away backing', 'Embroidery on a cut away stabiliser backing. Keep stitch density low.'), C('light', 'Light density', 'Low density stitch, with a soft mesh backing.')],
  });
  const fibres = att.filter((a) => a.kind === 'applique' && a.fabric?.id && hostFab(a) && (NON_COTTON.has(a.fabric.id) !== NON_COTTON.has(hostFab(a)!) || isKnit(a.fabric.id) !== isKnit(hostFab(a)!)));
  if (fibres.length) add({
    id: 'applique-fibre', title: 'Appliques in a different fibre',
    text: 'An applique is cut from a different fibre or cloth type than the piece it is sewn to. Say how shrinkage is handled.',
    why: 'Different fibres shrink and stretch differently in a wash. The applique or the cloth around it then puckers.',
    where: fibres.map(trimName),
    choices: [C('prewash', 'Pre-shrink the applique cloth', 'Applique cloth is pre-shrunk before cutting.'), C('after', 'Sew on after the wash', 'Appliques are sewn on after any garment wash.'), C('test', 'Shrinkage test', 'A shrinkage test is done on both cloths. Applique is cut to match.')],
  });

  // ---- labels (advice) ----
  const labels = att.filter((a) => a.kind === 'label');
  const groups = uniq(ids.map(fibreOf));
  if (groups.length >= 2) add({
    id: 'care-fibres', level: 'advice', title: 'Care label with mixed fibres',
    text: `This garment uses ${groups.join(', ')}. Say what the care label lists.`,
    why: 'Fibre content and care rules must match what is in the garment. A label that says machine wash is wrong if it has leather or wool.',
    where: pieces.map((p) => `${p.name} (${fibreOf(p.fabric.id)})`).filter((v, i, a) => a.indexOf(v) === i),
    choices: [C('all', 'List every fibre', 'The care label lists every fibre by share, and follows the most careful fibre for washing.'), C('shell', 'Shell fabric only', 'The label lists the main cloth. Trims under 15 percent are left out as the law allows.')],
  });
  if (!labels.some((a) => /care|wash|content/i.test(a.name))) add({
    id: 'care-label', level: 'advice', title: 'Care label',
    text: 'There is no care label on this garment. Say who supplies it.',
    why: 'Most markets require washing care and fibre content on every garment.',
    where: [], choices: [C('factory', 'Factory supplies it', 'The factory sews a care label with fibre content and washing symbols at the left side seam.'), C('own', 'I supply it', 'The brand supplies the care labels. The factory sews them at the left side seam.')],
  });
  if (!labels.some((a) => /size|brand|logo|main/i.test(a.name))) add({
    id: 'size-label', level: 'advice', title: 'Size and brand label',
    text: 'There is no size or brand label on this garment. Say who supplies it.',
    why: 'Without a size label stock gets mixed up, and the brand label is how people know who made it.',
    where: [], choices: [C('factory', 'Factory supplies it', 'The factory sews a size label with the brand name at the centre back neck.'), C('own', 'I supply it', 'The brand supplies size and brand labels. The factory sews them at the centre back neck.')],
  });

  // ---- bands ----
  const bands = (edits?.bands ?? []).filter((b) => b.stripes.reduce((s, x) => s + x.height, 0) >= 3);
  if (bands.length) add({
    id: 'band-method', title: 'Large bands: woven or printed',
    text: `A band across the garment is ${bands.map((b) => b.method).filter((v, i, a) => a.indexOf(v) === i).join(' and ')}. Confirm the method, as a large band is a big job either way.`,
    why: 'A printed band is cheap but can crack and fade. A woven or cut and sewn band lasts but costs more and needs matching at seams.',
    where: bands.map((b, i) => `Band ${i + 1} (${b.method})`),
    choices: [C('asis', 'Make it as drawn', `Bands are made as drawn: ${bands.map((b) => b.method).join(', ')}.`), C('strike', 'Sample first', 'The factory makes a strike off sample of each band and the colours before bulk.')],
  });

  // ---- distressing ----
  const holeP = uniq(strokes.filter((s) => ['hole', 'rip', 'pinhole'].includes(s.k)).map((s) => s.pieceId));
  if (holeP.length) add({
    id: 'distress-holes', title: 'Holes and rips: stop the run',
    text: 'Holes or rips are cut into the cloth. Say how the edges are held.',
    why: 'A cut edge keeps fraying and running in the wash and in wear, and the hole grows beyond the design.',
    where: holeP.map(pname),
    choices: [C('bartack', 'Bar tack the ends', 'Both ends of every rip and hole are bar tacked. Knits get a fusible backing too.'), C('backing', 'Backing behind', 'A backing patch is stitched behind each hole and rip.'), C('free', 'Left free', 'Edges are left to fray. Wear and wash growth is accepted.')],
  });
  const rawP = uniq(strokes.filter((s) => s.k === 'rawhem' || s.k === 'fray').map((s) => s.pieceId));
  if (rawP.length) add({
    id: 'raw-hems', title: 'Raw hems and frayed edges',
    text: 'Some edges are left raw. Say whether they are secured.',
    why: 'A raw edge fray keeps going in every wash. Left alone it can reach the seam and unravel it.',
    where: rawP.map(pname),
    choices: [C('stitched', 'Stitched just in', 'A line of stitching sits 3 to 5 mm in from the raw edge to stop the fray reaching the seam.'), C('serged', 'Overlock it', 'The edge is overlocked and not left raw.'), C('raw', 'Fully raw', 'Edge is left completely raw. Fray after wash is accepted.')],
  });

  return out;
}

/** Number of checks that still need an answer and count as a notice (advice never does). */
export const openChecks = (checks: ProductionCheck[]) => checks.filter((c) => c.level === 'confirm' && !c.resolved).length;

export interface CheckRow { title: string; why: string; decision: string; where: string; confirm: boolean }
/** Rows for the tech pack page: what, why, decision (or TO CONFIRM) and where. */
export function checkRows(checks: ProductionCheck[]): CheckRow[] {
  return checks.map((c) => ({
    title: c.title, why: c.why, where: c.where.join('; ') || 'Whole garment',
    decision: c.resolved ? (c.answer ?? '') : c.level === 'confirm' ? `TO CONFIRM: ${c.text}` : `Not decided. ${c.text}`,
    confirm: c.level === 'confirm' && !c.resolved,
  }));
}
