// Estimates every body measurement the user has not typed from the few that matter most (sex, height, chest or
// bust, waist, hips). Standard adult proportions (ISO 8559 / ANSUR II style ratios), cross-checked against a measured
// sample in tests/fixtures/bodyFit.ts. The body is drawn to tape-measure to every value, estimated or typed.

import type { Body } from '../three/body';

/** Main measurements that can be left to the estimate (stored on the body, listed in body.est while estimated). */
export const MAIN_ESTIMATED = ['shoulder', 'arm', 'inseam', 'neck'] as const;
export type MainEstimated = (typeof MAIN_ESTIMATED)[number];

const r5 = (v: number) => Math.round(v * 2) / 2;

/** Estimates of the main measurements from sex, height, chest (bust), waist and hips; rounded to 0.5 cm. */
export function estimateMain(b: Pick<Body, 'sex' | 'height' | 'chest' | 'waist' | 'hips'>): Record<MainEstimated, number> {
  const fem = b.sex === 'female', H = b.height, C = b.chest;
  return {
    // shoulder point to shoulder point across the back: frame (height) plus build (chest)
    shoulder: r5(fem ? 0.12 * H + 0.215 * C : 0.13 * H + 0.23 * C),
    // shoulder point to wrist bone, arm hanging
    arm: r5((fem ? 0.345 : 0.354) * H),
    inseam: r5((fem ? 0.46 : 0.457) * H),
    neck: r5(fem ? 0.24 * C + 0.07 * H - 0.2 : 0.28 * C + 0.065 * H - 0.4),
  };
}

/** Estimates of the detail measurements (left empty on the body until the user types one). */
export function estimateDetail(b: Body) {
  const fem = b.sex === 'female';
  return {
    thigh: b.hips * 0.575,
    knee: (b.thigh ?? b.hips * 0.575) * 0.64,
    calf: b.hips * 0.37,
    // a woman's arm is slimmer for her bust (bust includes breast tissue); her wrist is larger for her neck
    bicep: fem ? b.chest * 0.29 : b.chest * 0.31,
    wrist: fem ? b.neck * 0.46 : b.neck * 0.43,
    ankle: b.hips * 0.225,
    head: 57 + 0.15 * (b.height - 175),
    /** rib cage just under the bust (a man: under the chest muscles) */
    underbust: fem ? b.chest * 0.25 + b.waist * 0.75 : b.chest * 0.62 + b.waist * 0.38,
    /** high hip, over the top of the hip bones, about half way from the waist to the hips */
    highHip: b.waist + 0.6 * (b.hips - b.waist),
    /** degrees the shoulder line falls from the side of the neck to the shoulder point */
    shoulderSlope: fem ? 18 : 20,
    /**
     * nape (the bone at the base of the neck) to the natural waist, down the spine. Set so the estimated waist sits where
     * the drafts and the cloth simulation are tuned (0.62 x height for a man, 0.63 for a woman); typical tape readings
     * are 1 to 3 cm longer (ISO 8559 tables: about 0.25 x height), a typed value moves the waist down to match.
     */
    backLength: (fem ? 0.226 : 0.237) * b.height,
  };
}
export type DetailKey = keyof ReturnType<typeof estimateDetail>;

/** Is this measurement the user's own (typed), not an estimate? Old projects have no est list: all typed. */
export const isUserSet = (b: Body, k: keyof Body) => b[k] !== undefined && !(b.est ?? []).includes(k as MainEstimated);

/** The body with every estimated main measurement worked out again from the current main inputs. User values never change. */
export function refreshEstimates(b: Body): Body {
  const est = (b.est ?? []).filter((k): k is MainEstimated => (MAIN_ESTIMATED as readonly string[]).includes(k));
  if (!est.length) return b;
  const e = estimateMain(b);
  const out = { ...b };
  for (const k of est) out[k] = e[k];
  return out;
}

/** A whole body from the five important inputs; everything else estimated (and marked so). */
export function bodyFromCore(core: Pick<Body, 'sex' | 'height' | 'chest' | 'waist' | 'hips'> & Partial<Body>): Body {
  const e = estimateMain(core);
  const est = MAIN_ESTIMATED.filter((k) => core[k] === undefined);
  const b: Body = { ...core, shoulder: core.shoulder ?? e.shoulder, arm: core.arm ?? e.arm, inseam: core.inseam ?? e.inseam, neck: core.neck ?? e.neck } as Body;
  if (est.length) b.est = [...est];
  return b;
}

/**
 * Set (or clear, v undefined) one measurement, as the Body card does: a typed value is the user's own from then on;
 * clearing a main measurement goes back to its estimate; estimated main measurements follow the main inputs.
 */
export function setMeasurement(b: Body, key: keyof Body, v: number | undefined): Body {
  const out = { ...b } as Body & Record<string, unknown>;
  const main = (MAIN_ESTIMATED as readonly string[]).includes(key as string);
  let est = [...(b.est ?? [])];
  if (v === undefined) {
    if (main) { if (!est.includes(key as MainEstimated)) est.push(key as MainEstimated); }
    else delete out[key as string];
  } else {
    out[key as string] = v;
    est = est.filter((k) => k !== key);
  }
  if (est.length) out.est = est; else delete out.est;
  return refreshEstimates(out);
}
