// Pure hand geometry + gesture classification helpers.

export interface Pt {
  x: number;
  y: number;
  z: number;
}

export interface RawHand {
  /** Normalised image landmarks (NOT mirrored). */
  lm: Pt[];
  /** Metric world landmarks. */
  world: Pt[];
  /** Subject's own hand (as reported by MediaPipe on an un-mirrored feed). */
  label: "Left" | "Right";
  score: number;
}

export type Gesture = "none" | "open" | "fist" | "point" | "victory" | "three" | "rock" | "pinky" | "phone" | "pinch";

export interface HandFeatures {
  /** Curl ratios (tip-wrist / mcp-wrist) for index, middle, ring, pinky. */
  r: [number, number, number, number];
  thumbD: number;
  /** thumb tip ↔ index tip, in palm lengths ("pinch") */
  pinchD: number;
  /** 2D cross product of (wrist→index MCP) × (wrist→pinky MCP) in mirrored space: > 0 for a right hand showing its palm */
  crossZ: number;
  /** palm length (wrist → index MCP) in image-height units — used to compare hand sizes across hands */
  size: number;
  widthRatio: number;
  tipSpread: number;
  /** Bigger = closer to the lens. Rotation-compensated. */
  depth: number;
  /** Mirrored, normalised (0..1) landmark positions. */
  m: Pt[];
}

const d3 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const DEPTH_SEGMENTS: [number, number][] = [
  [0, 5], [0, 9], [0, 13], [0, 17], [5, 9], [9, 13], [13, 17],
];

export function computeFeatures(raw: RawHand, aspect: number): HandFeatures {
  const w = raw.world;
  const m: Pt[] = raw.lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
  const palm = Math.max(1e-5, d3(w[0], w[9]));

  const ratio = (tip: number, mcp: number) => d3(w[tip], w[0]) / Math.max(1e-5, d3(w[mcp], w[0]));
  const r: [number, number, number, number] = [ratio(8, 5), ratio(12, 9), ratio(16, 13), ratio(20, 17)];

  const thumbD = d3(w[4], w[5]) / palm;
  const pinchD = d3(w[4], w[8]) / palm;
  const tipSpread = Math.max(d3(w[8], w[12]), d3(w[12], w[16]), d3(w[16], w[20])) / palm;

  const a2 = (i: number, j: number) => Math.hypot((m[i].x - m[j].x) * aspect, m[i].y - m[j].y);
  const widthRatio = a2(5, 17) / Math.max(1e-5, a2(0, 9));

  const v1x = (m[5].x - m[0].x) * aspect;
  const v1y = m[5].y - m[0].y;
  const v2x = (m[17].x - m[0].x) * aspect;
  const v2y = m[17].y - m[0].y;
  const crossZ = v1x * v2y - v1y * v2x;
  const size = Math.hypot((m[0].x - m[9].x) * aspect, m[0].y - m[9].y);

  let s2 = 0;
  let s3 = 0;
  for (const [i, j] of DEPTH_SEGMENTS) {
    s2 += a2(i, j);
    s3 += d3(w[i], w[j]);
  }
  const depth = s2 / Math.max(1e-5, s3);

  return { r, thumbD, pinchD, crossZ, size, widthRatio, tipSpread, depth, m };
}

export const THUMB_OUT = 0.62;
export const THUMB_ON = 0.68;
export const THUMB_OFF = 0.52;
/** a finger counts as extended above EXT_ON and only as curled again below EXT_OFF (hysteresis) */
export const EXT_ON = 1.62;
export const EXT_OFF = 1.42;

export function thumbExtended(f: HandFeatures): boolean {
  return f.thumbD > THUMB_OUT;
}

/** Updates the per-finger extended / curled state (index, middle, ring, pinky) with hysteresis. */
export function updateExt(ext: boolean[], r: number[], thumbD?: number) {
  for (let i = 0; i < 4; i++) {
    if (!ext[i] && r[i] > EXT_ON) ext[i] = true;
    else if (ext[i] && r[i] < EXT_OFF) ext[i] = false;
  }
  // the thumb (slot 4) has its own hysteresis, so a thumb hovering near the threshold cannot flip the pose
  if (thumbD !== undefined) {
    if (!ext[4] && thumbD > THUMB_ON) ext[4] = true;
    else if (ext[4] && thumbD < THUMB_OFF) ext[4] = false;
  }
}

/** Classifies a non-pinching hand pose from the (hysteresis-stabilised) finger states. */
export function classify(f: HandFeatures, ext: boolean[]): Gesture {
  const [i, m, r, p] = ext;
  if (i && m && r && p) return "open";
  if (i && m && r && !p) return "three";
  if (i && m && !r && !p) return "victory";
  if (i && !m && !r && p) return "rock";
  if (i && !m && !r && !p) return "point";
  // pinky alone: with the thumb stuck out it is the "phone call" sign, with the thumb tucked it is just the pinky
  if (!i && !m && !r && p) return ext[4] ? "phone" : "pinky";
  if (!i && !m && !r && !p && f.r.every((v) => v < 1.55) && !thumbExtended(f)) return "fist";
  return "none";
}

export function mean(pts: Pt[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
}
