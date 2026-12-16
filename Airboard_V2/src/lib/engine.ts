import {
  BG_OPACITY,
  BG_SCALE,
  CARD_H,
  CARD_W,
  COLORS,
  DEFAULT_FONT,
  LINK_COLORS,
  MAX_FONT,
  MAX_H,
  MIN_FONT,
  MIN_H,
} from "./theme";
import { classify, computeFeatures, updateExt, THUMB_OUT, type Gesture, type HandFeatures, type RawHand } from "./hand";
import { caretAt, caretXY, cpLen, type CaretLayout } from "./caret";
import { buildKeyboard, keyAt, type KeyboardGeom, type Lang } from "./keyboard";
import type { VoiceCtl, VoiceState } from "./voice";
import type { Sfx } from "./sound";

export type Layer = "fg" | "bg";
/** The main hand pans, selects and creates; the second hand frame-selects and multi-selects. */
export type Role = "main" | "second";
export type MainHand = "right" | "left";

export interface Card {
  id: string;
  /** animated centre (world) */
  x: number;
  y: number;
  /** target centre (world) */
  tx: number;
  ty: number;
  w: number;
  h: number;
  text: string;
  fontSize: number;
  layer: Layer;
  /** layer previewed while dragging */
  preview: Layer | null;
  color: string;
  groupId: string | null;
  /** position inside its stack (0 = front) */
  stack: number;
  /** animated stack position (drives the diagonal offset) */
  st: number;
  /** animated scale / opacity */
  s: number;
  o: number;
  z: number;
  dragging: boolean;
  /** highlighter marks: [from, to) ranges of characters */
  marks: [number, number][];
}

export interface Link {
  id: string;
  a: string;
  b: string;
}

export interface Toast {
  id: number;
  text: string;
  until: number;
}

export interface Placement {
  cx: number;
  cy: number;
  rot: number;
  s: number;
}

export interface Hit {
  card: Card;
  /** "edge" = the bottom line of the card (height handle) */
  part: "body" | "edge";
}

/** Selection frame, in screen coordinates. */
export interface Marquee {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type MouseDownResult =
  | { type: "card"; card: Card; part: "body" | "edge"; wasActive: boolean }
  | { type: "void" }
  | null;

export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MenuId = "hl" | "copy" | "cut" | "paste";
export interface MenuItem {
  id: MenuId;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface MenuGeom {
  x: number;
  y: number;
  w: number;
  h: number;
  items: MenuItem[];
}
/** the system clipboard (set by the app): writing is best effort, reading may need the user's permission */
export interface ClipboardLike {
  write(text: string): void;
  read(prompt: boolean): Promise<string | null>;
}
export interface LinkView {
  /** cards shown (the linked ones, plus any unlinked during this visit so that a mistake can be undone) */
  visible: Set<string>;
  /** shown but currently without a link */
  loose: Set<string>;
  origin: Map<string, { tx: number; ty: number; layer: Layer }>;
  /** the card the next fist will link / unlink with */
  source: string | null;
  savedView: { zoom: number; panX: number; panY: number };
}

/** A foreground card that was moved to the side while a group is expanded. */
export interface Aside {
  id: string;
  /** where it was */
  ox: number;
  oy: number;
  /** where it was put */
  nx: number;
  ny: number;
}

/** Rolling FPS / latency numbers shown by the diagnostic overlay. */
export interface Diag {
  on: boolean;
  /** camera frames read per second */
  camFps: number;
  /** display frames per second */
  appFps: number;
  /** ms inside the hand model (smoothed) */
  detMs: number;
  /** worst recent detection time */
  detMax: number;
  /** most recent detection time */
  detLast: number;
  /** ms in the engine for this frame */
  stepMs: number;
  /** ms between a camera frame reaching the screen and us reading it */
  ageMs: number;
  /** current cursor filter time constant */
  smoothMs: number;
  hands: number;
  /** camera frames we could not use (superseded or unreadable) */
  skipped: number;
  /** frames driven by requestVideoFrameCallback */
  rvfc: boolean;
  /** inference delegate currently in use */
  delegate: string;
  /** a camera is running */
  live: boolean;
}

export interface Expanded {
  gid: string;
  /** where the collapsed stack lives */
  ax: number;
  ay: number;
  layer: Layer;
  frame: Frame;
  /** the other foreground cards, moved out of the way until the group collapses */
  aside: Aside[];
}

interface XY {
  x: number;
  y: number;
}

/**
 * Cursor follower. A plain low-pass either jitters (short time constant) or lags (long one), so this one
 * does three things instead: it filters the raw target lightly, it *holds* the output while the hand rests
 * (no jitter at all), and while the hand moves it follows fast and looks a little ahead to pay back its own
 * filter lag. `lag` reports the time constant it is currently running at, for the diagnostics overlay.
 */
interface Filt {
  x: number;
  y: number;
  /** filtered raw target */
  fx: number;
  fy: number;
  /** filtered target velocity, px/ms */
  vx: number;
  vy: number;
  still: number;
  frozen: boolean;
  lag: number;
}

/** px/ms below this the hand counts as resting (heavily smoothed velocity, so noise reads as rest) */
const STILL_V = 0.05;
/** px/ms that wakes a frozen follower up again */
const UNFREEZE_V = 0.09;
/** px the output may sit from the target before "settled" */
const STILL_D = 4;
/** ms of stillness needed before the follower holds */
const FREEZE_MS = 110;
/** px of real movement that ends a hold */
const RELEASE = 6;
/** ms of look-ahead used to cancel the filter + camera lag */
const PREDICT_MS = 16;
/** palm centres closer than this multiple of the hand's own size count as palms pressed together */
const PALM_TOUCH = 1.35;
/** how far the thumb and index may part from the tightest point of a pinch before it counts as an unpinch */
const SEP_RATIO = 0.12;
/** thumb-index distance, as a fraction of this hand's own open distance, that counts as pinching */
const PINCH_ON = 0.45;
/** a pinch may start from here — i.e. the fingers have been apart since the last one */
const ARM_RATIO = 0.45;
/** palm lengths per ms of closing that counts as a closing motion (1.5 per second: a relaxed pinch) */
const CLOSE_VEL = 0.0015;

function newFilt(): Filt {
  return { x: 0, y: 0, fx: 0, fy: 0, vx: 0, vy: 0, still: 0, frozen: false, lag: 0 };
}

function follow(f: Filt, tx: number, ty: number, dt: number, init: boolean) {
  if (init) {
    f.x = f.fx = tx;
    f.y = f.fy = ty;
    f.vx = f.vy = 0;
    f.still = 0;
    f.frozen = false;
    f.lag = 0;
    return;
  }
  // 1. filter on the raw target: this is what keeps a moving hand from looking shaky, so it is fairly strong
  const aF = 1 - Math.exp(-dt / 52);
  const px = f.fx;
  const py = f.fy;
  f.fx += (tx - f.fx) * aF;
  f.fy += (ty - f.fy) * aF;
  // 2. velocity, smoothed over a long window so jitter averages out to "resting"
  const aV = 1 - Math.exp(-dt / 150);
  f.vx += ((f.fx - px) / dt - f.vx) * aV;
  f.vy += ((f.fy - py) / dt - f.vy) * aV;
  const speed = Math.hypot(f.vx, f.vy);
  const dist = Math.hypot(f.fx - f.x, f.fy - f.y);

  // 3. jitter gate: hold the output while the hand is essentially still
  if (f.frozen) {
    if (dist > RELEASE || speed > UNFREEZE_V) {
      f.frozen = false;
      f.still = 0;
    } else {
      f.lag = 0;
      return;
    }
  } else if (speed < STILL_V && dist < STILL_D) {
    f.still += dt;
    if (f.still > FREEZE_MS) {
      f.frozen = true;
      f.still = 0;
      return;
    }
  } else {
    f.still = 0;
  }

  // 4. follow the predicted target with a speed-dependent time constant
  const tau = clamp(80 / (1 + speed * 18), 20, 80);
  const a = 1 - Math.exp(-dt / tau);
  f.x += (f.fx + f.vx * PREDICT_MS - f.x) * a;
  f.y += (f.fy + f.vy * PREDICT_MS - f.y) * a;
  f.lag = tau;
}

interface Grab {
  kind: "move" | "resize" | "link" | "pan" | "marquee" | "select";
  ids: string[];
  anchorId: string;
  offX: number;
  offY: number;
  /** per-card offsets when several selected cards are moved together */
  offs: Record<string, XY> | null;
  /** moving a multi-selection (no stacking on drop) */
  multi: boolean;
  startLayer: Layer;
  pending: Layer;
  baseDepth: number;
  startedAt: number;
  startH: number;
  startY: number;
  topY: number;
  /** pan / marquee: screen position where the pinch started */
  sx0: number;
  sy0: number;
  /** pan: view offset when the pinch started */
  px0: number;
  py0: number;
}

export interface Pointer {
  id: string;
  sx: number;
  sy: number;
  depth: number;
  role: Role;
  grab: Grab | null;
}

interface Victory {
  mode: "zoom" | "font";
  x: number;
  y: number;
  z0: number;
  px: number;
  py: number;
  size0: number;
  id: string;
}

export interface Track extends Pointer {
  hint: string;
  lastSeen: number;
  /** mirrored, normalised wrist position */
  wx: number;
  wy: number;
  f: HandFeatures | null;
  /** smoothed palm centre (rigid part of the hand) */
  palm: Filt;
  /** smoothed index fingertip */
  tip: Filt;
  /** fingertip offset from the palm in units of hand size, frozen while the fingers close */
  offN: XY;
  /** stabilised pinch cursor (= palm + off) */
  pinch: XY;
  cur: XY;
  /** thumb + index closed */
  pinching: boolean;
  flip: number;
  cand: Gesture;
  candN: number;
  stable: Gesture;
  stableSince: number;
  prevG: Gesture;
  /** index-finger dwell (new card): where the fingertip settled, and since when */
  pointAnchor: XY | null;
  pointSince: number;
  pointHandled: boolean;
  progress: number;
  /** when the hand last turned into a fist, and no new fist "click" before fistLock */
  fistAt: number;
  fistLock: number;
  /** this fist was already handled as half of a "both fists" pair */
  fistPaired: boolean;
  /** one-shot flags for hold gestures (rock sign, pinky alone) and when the rock sign last ended */
  rockDone: boolean;
  dotDone: boolean;
  lastRockAt: number;
  /** 2D cross product of the hand (palm vs back of the hand) */
  cross: number;
  /** palm length in screen px — how big this hand looks, for comparing two hands */
  size: number;
  /** learned "wide open" thumb-index distance of this hand, and the value on the previous frame */
  pinchBase: number;
  pinchPrev: number;
  /** when the thumb-index distance last closed sharply (a closing motion makes the trigger sticky) */
  closeAt: number;
  /** tightest thumb-index distance reached during the current pinch */
  pinchMin: number;
  /** the fingers have been apart since the last pinch, so another one may start */
  pinchArmed: boolean;
  /** a fist is waiting to see whether the other hand joins it (= dark mode) */
  fistPending: boolean;
  fistPos: XY;
  vic: Victory | null;
  /** per-finger "extended" state with hysteresis (index, middle, ring, pinky) */
  ext: boolean[];
  /** smoothed finger curl ratios */
  sr: number[];
  /** the 3-finger gesture (expand / collapse) already fired during this hold */
  threeDone: boolean;
  /** the phone sign already toggled voice capture during this hold */
  phoneDone: boolean;
}

const KEY = "airboard:v1";
const MAIN_KEY = "airboard:main";
const DARK_KEY = "airboard:dark";
/** The part of the camera frame that maps onto the whole screen. */
const REGION = { x0: 0.1, x1: 0.9, y0: 0.08, y1: 0.86 };
/** hold the index finger still on empty canvas this long to create a card */
const DWELL_CREATE = 700;
/** the fingertip may wander this many px during that dwell */
const POINT_MOVE = 55;
/** two hands must be this far apart (fraction of the camera frame) before the roles may swap */
const ROLE_MARGIN = 0.1;
/** height of the grabbable bottom line of a card (world px at full size) */
const EDGE_H = 26;
/** a frame smaller than this (screen px) counts as a click on empty canvas */
const MIN_FRAME = 8;
/** hold index + middle + ring up this long to expand / collapse the selected group */
const THREE_HOLD = 600;
/** hold the rock sign this long to open / close the keyboard */
const ROCK_HOLD = 600;
/** hold the phone sign (thumb + pinky) this long to start / stop voice capture */
const PHONE_HOLD = 600;

/** show both palms this long to tidy the board */
const PALM_HOLD = 2000;
/** two fists within this time (ms) count as "both hands" = dark mode */
const FIST_PAIR = 350;
const PUSH = 1.25;
const PUSH_BACK = 1.12;
const PULL = 0.8;
const PULL_BACK = 0.9;
const MAX_CARDS = 60;
const GROUP_DX = 10;
const GROUP_DY = 8;
const GROUP_ROT = 2.4;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** a text edit replaced characters [p, p+removed) by `inserted` new ones: where does a highlight go? */
function shiftMark(m: [number, number], p: number, removed: number, inserted: number): [number, number] | null {
  const delta = inserted - removed;
  const nx = m[0] < p ? m[0] : m[0] >= p + removed ? m[0] + delta : p + inserted;
  const ny = m[1] <= p ? m[1] : m[1] >= p + removed ? m[1] + delta : p;
  return ny > nx ? [nx, ny] : null;
}

function mergeMarks(ms: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const m of ms.slice().sort((a, b) => a[0] - b[0])) {
    const l = out[out.length - 1];
    if (l && m[0] <= l[1]) l[1] = Math.max(l[1], m[1]);
    else out.push([m[0], m[1]]);
  }
  return out;
}


export class Engine {
  cards: Card[] = [];
  links: Link[] = [];
  view = { zoom: 1, panX: 0, panY: 0 };
  W: number;
  H: number;
  activeId: string | null = null;
  selectedGroup: string | null = null;
  expanded: Expanded | null = null;
  tracks: Track[] = [];
  toasts: Toast[] = [];
  trashHot = false;
  /** which physical hand is the main hand (the one on that side of the camera view) */
  mainHand: MainHand = "right";
  /** cards in the multi-selection (frame / second-hand fist) */
  multi = new Set<string>();
  /** the selection frame being drawn right now (screen coordinates) */
  marquee: Marquee | null = null;
  /** cards the frame would select if released now */
  marqueeHits = new Set<string>();
  /** cards whose bottom line is hovered / being dragged by a hand */
  edgeHot = new Set<string>();
  /** the view is gliding towards this target (after "tidy up") */
  viewAnim: { zoom: number; panX: number; panY: number } | null = null;
  /** dark mode (both hands fisted, keyboard closed) */
  dark = false;
  /** rolling FPS / latency figures for the diagnostic overlay */
  diag: Diag = {
    on: false,
    camFps: 0,
    appFps: 0,
    detMs: 0,
    detMax: 0,
    detLast: 0,
    stepMs: 0,
    ageMs: 0,
    smoothMs: 0,
    hands: 0,
    skipped: 0,
    rvfc: false,
    delegate: "—",
    live: false,
  };
  private appTs: number[] = [];
  private camTs: number[] = [];
  private camSeen = -1;
  /* virtual keyboard */
  kbOpen = false;
  kbLang: Lang = "en";
  kbShift = false;
  /** where the active (last) line of the typed card is, in card pixels – the card is fed up like typewriter paper */
  private lineY: { id: string; y: number } | null = null;
  private kbUndo: { t: number; by: string; before: string; after: string; caret: number } | null = null;
  kbHover = new Set<string>();
  kbFlash: { id: string; until: number } | null = null;
  /** typing sounds (set by the app) */
  sound: ((k: Sfx) => void) | null = null;
  private kbGeom: KeyboardGeom | null = null;
  private kbGeomKey = "";
  /** the view as it was before a typing mode (keyboard / voice) zoomed in on a card */
  private savedView: { zoom: number; panX: number; panY: number } | null = null;
  /* voice capture */
  voiceOn = false;
  voiceState: VoiceState = "off";
  voiceNote = "";
  voiceInterim = "";
  voiceHearing = false;
  /** the speech recogniser (set by the app) */
  voiceCtl: VoiceCtl | null = null;
  /* text caret of the card being typed in (a character boundary, 0..length) */
  caret = 0;
  private caretFor: string | null = null;
  private caretLayout: CaretLayout | null = null;
  private caretPend = -1;
  private caretPendN = 0;
  /* text selection: the other end of the selection (the caret is the moving end) */
  selAnchor: number | null = null;
  /** the Highlight / Copy / Cut / Paste menu that appears when a text selection is let go */
  menu: { kind: "sel" | "caret"; until: number } | null = null;
  menuHover: MenuId | null = null;
  /** the last option a fingertip was over (the fingertip swings away while a fist closes) */
  private menuMemo: { id: MenuId; at: number } | null = null;
  private menuAway = 0;
  private clipText = "";
  clipboard: ClipboardLike | null = null;
  /* linked-cards view */
  linkView: LinkView | null = null;
  private palmSince = 0;
  private palmLastOk = 0;
  private palmDone = false;
  dirty = true;

  private mouse: Pointer = { id: "mouse", sx: 0, sy: 0, depth: 1, role: "main", grab: null };
  private zc = 1;
  private idc = 1;
  private toastId = 1;
  private colorCursor = 0;
  private lastNow = 0;
  private saveDirty = false;
  private spawnCooldown = 0;

  constructor(W: number, H: number) {
    this.W = W;
    this.H = H;
    try {
      this.mainHand = localStorage.getItem(MAIN_KEY) === "left" ? "left" : "right";
      this.dark = localStorage.getItem(DARK_KEY) === "1";
    } catch {
      /* ignore */
    }
    if (!this.load()) this.seed();
  }

  /* ------------------------------------------------------------------ */
  /* basics                                                              */
  /* ------------------------------------------------------------------ */

  resize(W: number, H: number) {
    this.W = W;
    this.H = H;
    this.dirty = true;
  }

  touch() {
    this.dirty = true;
    this.saveDirty = true;
  }

  private uid() {
    return `c${Date.now().toString(36)}${(this.idc++).toString(36)}`;
  }

  card(id: string): Card | undefined {
    return this.cards.find((c) => c.id === id);
  }

  membersOf(gid: string): Card[] {
    return this.cards.filter((c) => c.groupId === gid).sort((a, b) => a.stack - b.stack);
  }

  private groupOf(card: Card): Card[] {
    return card.groupId ? this.membersOf(card.groupId) : [card];
  }

  private isExpandedMember(c: Card): boolean {
    return !!this.expanded && c.groupId === this.expanded.gid;
  }

  anchorOf(card: Card): Card {
    return this.groupOf(card)[0] ?? card;
  }

  scaleOf(layer: Layer) {
    return layer === "bg" ? BG_SCALE : 1;
  }

  worldOf(sx: number, sy: number): XY {
    return { x: (sx - this.view.panX) / this.view.zoom, y: (sy - this.view.panY) / this.view.zoom };
  }

  get activeCard(): Card | undefined {
    return this.activeId ? this.card(this.activeId) : undefined;
  }

  get trashVisible(): boolean {
    return [...this.tracks, this.mouse].some((p) => p.grab?.kind === "move");
  }

  trashRect() {
    const w = 330;
    const h = 140;
    const y = Math.max(this.H * 0.5, this.H - h - Math.max(84, this.H * 0.12));
    return { x: this.W / 2 - w / 2, y, w, h };
  }

  private inTrash(sx: number, sy: number) {
    const r = this.trashRect();
    const m = 30;
    return sx >= r.x - m && sx <= r.x + r.w + m && sy >= r.y - m && sy <= r.y + r.h + m;
  }

  stats() {
    let fg = 0;
    let bg = 0;
    for (const c of this.cards) c.layer === "fg" ? fg++ : bg++;
    return { fg, bg };
  }

  toast(text: string) {
    this.toasts.push({ id: this.toastId++, text, until: performance.now() + 2800 });
    if (this.toasts.length > 3) this.toasts.shift();
    this.dirty = true;
  }

  /** called once per display frame with this frame's measurements */
  recordFrame(
    now: number,
    s: { detMs: number; ageMs: number; stepMs: number; hands: number; cam: number; skipped: number; rvfc: boolean; delegate: string; live: boolean },
  ) {
    const push = (a: number[]) => {
      a.push(now);
      if (a.length > 61) a.shift();
    };
    push(this.appTs);
    if (s.cam !== this.camSeen) {
      this.camSeen = s.cam;
      push(this.camTs);
    }
    const rate = (a: number[]) => (a.length > 1 ? ((a.length - 1) * 1000) / (a[a.length - 1] - a[0]) : 0);
    const ema = (prev: number, v: number) => prev + (v - prev) * 0.1;
    const d = this.diag;
    d.camFps = rate(this.camTs);
    d.appFps = rate(this.appTs);
    d.detMs = ema(d.detMs, s.detMs);
    d.detMax = Math.max(d.detMax * 0.97, s.detMs);
    d.detLast = s.detMs;
    d.stepMs = ema(d.stepMs, s.stepMs);
    d.ageMs = ema(d.ageMs, s.ageMs);
    d.hands = s.hands;
    d.skipped = s.skipped;
    d.rvfc = s.rvfc;
    d.delegate = s.delegate;
    d.live = s.live;
    let lag = 0;
    for (const t of this.tracks) lag = Math.max(lag, t.palm.lag, t.tip.lag);
    d.smoothMs = lag;
    if (d.on) this.dirty = true;
  }

  setMainHand(h: MainHand) {
    this.mainHand = h;
    try {
      localStorage.setItem(MAIN_KEY, h);
    } catch {
      /* ignore */
    }
    this.toast(`Main hand: ${h === "right" ? "right" : "left"}`);
    this.dirty = true;
  }

  /* ------------------------------------------------------------------ */
  /* persistence                                                         */
  /* ------------------------------------------------------------------ */

  private makeCard(x: number, y: number, text = ""): Card {
    this.zc++;
    return {
      id: this.uid(),
      x,
      y,
      tx: x,
      ty: y,
      w: CARD_W,
      h: CARD_H,
      text,
      fontSize: DEFAULT_FONT,
      layer: "fg",
      preview: null,
      color: COLORS.card,
      groupId: null,
      stack: 0,
      st: 0,
      s: 1,
      o: 1,
      z: this.zc,
      dragging: false,
      marks: [],
    };
  }

  private seed() {
    const cx = this.W / 2;
    const cy = this.H / 2 - 20;
    this.cards.push(
      this.makeCard(
        cx - 130,
        cy,
        "Make a fist over me to select me. Show the rock sign to open the keyboard and type.\n\nHold your index finger up on empty canvas to create a new card.",
      ),
      this.makeCard(
        cx + 130,
        cy + 24,
        "Pinch to move me. Pinch my bottom line to change my height.\n\nPinch empty canvas to pan.",
      ),
    );
  }

  flush() {
    if (!this.saveDirty) return;
    this.saveDirty = false;
    const ex = this.expanded;
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          cards: this.cards.map((c) => {
            const inEx = !!ex && c.groupId === ex.gid;
            const aside = ex?.aside.find((a) => a.id === c.id);
            const home = aside && Math.abs(c.tx - aside.nx) < 2 && Math.abs(c.ty - aside.ny) < 2 ? aside : null;
            const lo = this.linkView?.origin.get(c.id);
            return {
              id: c.id,
              x: lo ? lo.tx : inEx && ex ? ex.ax : home ? home.ox : c.tx,
              y: lo ? lo.ty : inEx && ex ? ex.ay : home ? home.oy : c.ty,
              w: c.w,
              h: c.h,
              text: c.text,
              fontSize: c.fontSize,
              layer: lo ? lo.layer : inEx && ex ? ex.layer : c.layer,
              color: c.color,
              groupId: c.groupId,
              stack: c.stack,
              z: c.z,
              marks: c.marks,
            };
          }),
          links: this.links,
          view: this.linkView?.savedView ?? this.savedView ?? this.view,
          colorCursor: this.colorCursor,
          zc: this.zc,
        }),
      );
    } catch {
      /* ignore */
    }
  }

  private load(): boolean {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!Array.isArray(d.cards) || d.cards.length === 0) return false;
      this.cards = d.cards.map((c: Partial<Card> & { id: string }) => {
        const layer: Layer = c.layer === "bg" ? "bg" : "fg";
        return {
          id: c.id,
          x: c.x ?? 0,
          y: c.y ?? 0,
          tx: c.x ?? 0,
          ty: c.y ?? 0,
          w: c.w ?? CARD_W,
          h: c.h ?? CARD_H,
          text: c.text ?? "",
          fontSize: c.fontSize ?? DEFAULT_FONT,
          layer,
          preview: null,
          color: c.color ?? COLORS.card,
          groupId: c.groupId ?? null,
          stack: c.stack ?? 0,
          st: c.stack ?? 0,
          s: this.scaleOf(layer),
          o: layer === "bg" ? BG_OPACITY : 1,
          z: c.z ?? 1,
          dragging: false,
          marks: Array.isArray(c.marks) ? c.marks : [],
        } as Card;
      });
      this.links = Array.isArray(d.links) ? d.links : [];
      if (d.view && typeof d.view.zoom === "number") this.view = { ...d.view };
      this.colorCursor = d.colorCursor ?? 0;
      this.zc = Math.max(d.zc ?? 1, ...this.cards.map((c) => c.z)) + 1;
      this.recolorLinks();
      return true;
    } catch {
      return false;
    }
  }

  clearAll() {
    this.cards = [];
    this.links = [];
    this.activeId = null;
    this.selectedGroup = null;
    this.expanded = null;
    this.multi.clear();
    this.marquee = null;
    this.marqueeHits.clear();
    this.linkView = null;
    this.selAnchor = null;
    this.menu = null;
    this.seed();
    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.touch();
  }

  /* ------------------------------------------------------------------ */
  /* geometry                                                            */
  /* ------------------------------------------------------------------ */

  place(c: Card): Placement {
    const i = Math.min(c.st, 5);
    return {
      cx: c.x + i * GROUP_DX * c.s,
      cy: c.y + i * GROUP_DY * c.s,
      rot: (i * GROUP_ROT * Math.PI) / 180,
      s: c.s,
    };
  }

  order(): Card[] {
    const rank = (c: Card) => (c.dragging ? 2 : c.layer === "fg" ? 1 : 0);
    return this.cards.slice().sort((a, b) => rank(a) - rank(b) || a.z - b.z);
  }

  /** background cards are hidden while a group is expanded */
  isHidden(c: Card): boolean {
    if (this.linkView) return !this.linkView.visible.has(c.id);
    return !!this.expanded && c.layer === "bg" && !c.dragging;
  }

  /** a card can be resized by its bottom line unless it sits inside a collapsed stack */
  showEdge(c: Card): boolean {
    return !c.groupId || this.isExpandedMember(c);
  }

  hitTest(
    wx: number,
    wy: number,
    opts: { filter?: (c: Card) => boolean; margin?: number; edges?: boolean } = {},
  ): Hit | null {
    const margin = opts.margin ?? 10;
    const ord = this.order();
    for (let i = ord.length - 1; i >= 0; i--) {
      const c = ord[i];
      if (opts.filter && !opts.filter(c)) continue;
      if (this.isHidden(c)) continue;
      const p = this.place(c);
      const dx = wx - p.cx;
      const dy = wy - p.cy;
      const cos = Math.cos(-p.rot);
      const sin = Math.sin(-p.rot);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const hw = (c.w / 2) * p.s;
      const hh = (c.h / 2) * p.s;
      if (Math.abs(lx) <= hw + margin && Math.abs(ly) <= hh + margin) {
        // the bottom line of the card is the height handle
        if (opts.edges && this.showEdge(c)) {
          const zone = Math.min(Math.max(EDGE_H * p.s, 22 / this.view.zoom), hh * 0.5);
          if (ly >= hh - zone) return { card: c, part: "edge" };
        }
        return { card: c, part: "body" };
      }
    }
    return null;
  }

  /** cards (whole stacks) touched by a screen-space frame */
  private cardsInFrame(m: Marquee): Set<string> {
    const a = this.worldOf(Math.min(m.x0, m.x1), Math.min(m.y0, m.y1));
    const b = this.worldOf(Math.max(m.x0, m.x1), Math.max(m.y0, m.y1));
    const out = new Set<string>();
    for (const c of this.cards) {
      const p = this.place(c);
      const hw = (c.w / 2) * p.s;
      const hh = (c.h / 2) * p.s;
      if (this.isHidden(c) || p.cx + hw < a.x || p.cx - hw > b.x || p.cy + hh < a.y || p.cy - hh > b.y) continue;
      if (c.groupId && !this.isExpandedMember(c)) for (const g of this.membersOf(c.groupId)) out.add(g.id);
      else out.add(c.id);
    }
    return out;
  }

  linkGeom(l: Link) {
    const a = this.card(l.a);
    const b = this.card(l.b);
    if (!a || !b) return null;
    const pa = this.place(a);
    const pb = this.place(b);
    const hwA = (a.w / 2) * pa.s;
    const hhA = (a.h / 2) * pa.s;
    const hwB = (b.w / 2) * pb.s;
    const hhB = (b.h / 2) * pb.s;
    const dx = pb.cx - pa.cx;
    const dy = pb.cy - pa.cy;
    let x1: number, y1: number, x2: number, y2: number;
    let c1x: number, c1y: number, c2x: number, c2y: number;
    if (Math.abs(dx) / (hwA + hwB) >= Math.abs(dy) / (hhA + hhB)) {
      const sg = dx >= 0 ? 1 : -1;
      x1 = pa.cx + sg * hwA;
      y1 = pa.cy;
      x2 = pb.cx - sg * hwB;
      y2 = pb.cy;
      const off = Math.max(36, Math.abs(x2 - x1) * 0.5);
      c1x = x1 + sg * off;
      c1y = y1;
      c2x = x2 - sg * off;
      c2y = y2;
    } else {
      const sg = dy >= 0 ? 1 : -1;
      x1 = pa.cx;
      y1 = pa.cy + sg * hhA;
      x2 = pb.cx;
      y2 = pb.cy - sg * hhB;
      const off = Math.max(36, Math.abs(y2 - y1) * 0.5);
      c1x = x1;
      c1y = y1 + sg * off;
      c2x = x2;
      c2y = y2 - sg * off;
    }
    return {
      d: `M ${x1} ${y1} C ${c1x} ${c1y} ${c2x} ${c2y} ${x2} ${y2}`,
      x1,
      y1,
      x2,
      y2,
      mx: (x1 + 3 * c1x + 3 * c2x + x2) / 8,
      my: (y1 + 3 * c1y + 3 * c2y + y2) / 8,
      faded: a.layer === "bg" || b.layer === "bg",
      hidden: this.isHidden(a) || this.isHidden(b),
    };
  }

  /* ------------------------------------------------------------------ */
  /* card operations                                                     */
  /* ------------------------------------------------------------------ */

  bringToFront(cards: Card[]) {
    this.zc++;
    for (const c of cards) c.z = this.zc - c.stack * 0.001;
  }

  addCard(sx: number, sy: number, opts: { text?: string; activate?: boolean } = {}): Card | null {
    if (this.cards.length >= MAX_CARDS) {
      this.toast("Card limit reached");
      return null;
    }
    const w = this.worldOf(sx, sy);
    const c = this.makeCard(w.x, w.y, opts.text ?? "");
    c.s = 0.6;
    c.o = 0;
    this.cards.push(c);
    this.multi.clear();
    if (opts.activate !== false) this.activeId = c.id;
    this.refocus();
    this.touch();
    return c;
  }

  /** the text box changed (physical keyboard): keep the highlights where they belong */
  setText(id: string, text: string, caret?: number) {
    const c = this.card(id);
    if (!c) return;
    if (c.text !== text) {
      if (c.marks.length) {
        const a = Array.from(c.text);
        const b = Array.from(text);
        const m = Math.min(a.length, b.length);
        let p = 0;
        while (p < m && a[p] === b[p]) p++;
        let sfx = 0;
        while (sfx < m - p && a[a.length - 1 - sfx] === b[b.length - 1 - sfx]) sfx++;
        const removed = a.length - p - sfx;
        const inserted = b.length - p - sfx;
        c.marks = mergeMarks(c.marks.map((mk) => shiftMark(mk, p, removed, inserted)).filter((mk): mk is [number, number] => !!mk));
      }
      c.text = text;
    }
    if (id === this.activeId) {
      this.caretFor = id;
      this.caret = caret ?? cpLen(text);
      this.selAnchor = null;
      this.closeMenu();
    }
    this.touch();
  }

  setActive(id: string | null) {
    if (this.activeId === id) return;
    this.activeId = id;
    this.selAnchor = null;
    this.closeMenu();
    if (this.kbOpen) {
      if (id) this.focusCard();
      else this.closeKeyboard(false);
    }
    if (this.voiceOn) {
      if (id) this.focusVoice();
      else this.stopVoice();
    }
    this.dirty = true;
  }

  toggleActive(id: string) {
    this.setActive(this.activeId === id ? null : id);
  }

  deleteCards(ids: string[]) {
    const set = new Set(ids);
    const neighbours = new Set<string>();
    this.links = this.links.filter((l) => {
      const hit = set.has(l.a) || set.has(l.b);
      if (hit) {
        if (!set.has(l.a)) neighbours.add(l.a);
        if (!set.has(l.b)) neighbours.add(l.b);
      }
      return !hit;
    });
    const gids = new Set(this.cards.filter((c) => set.has(c.id) && c.groupId).map((c) => c.groupId as string));
    this.cards = this.cards.filter((c) => !set.has(c.id));
    gids.forEach((g) => this.normalizeGroup(g));
    neighbours.forEach((id) => this.refreshColor(id));
    if (this.activeId && set.has(this.activeId)) this.activeId = null;
    for (const id of ids) this.multi.delete(id);
    this.syncGroupState();
    if (this.linkView) this.layoutLinks();
    this.touch();
  }

  /** Delete a single card (used by the × button). */
  deleteCard(id: string) {
    this.deleteCards([id]);
    this.toast("Card deleted");
  }

  private normalizeGroup(gid: string) {
    const m = this.membersOf(gid);
    m.forEach((c, i) => (c.stack = i));
    if (m.length <= 1) {
      m.forEach((c) => {
        c.groupId = null;
        c.stack = 0;
      });
    }
  }

  private syncGroupState() {
    if (this.selectedGroup && this.membersOf(this.selectedGroup).length < 2) this.selectedGroup = null;
    if (this.expanded && this.membersOf(this.expanded.gid).length < 2) this.releaseExpanded();
  }

  private merge(dragged: Card[], target: Card) {
    const targetMembers = this.groupOf(target);
    const anchor = targetMembers[0];
    const gid = target.groupId ?? `g${this.uid()}`;
    const front = dragged.slice().sort((a, b) => a.stack - b.stack);
    const order = [...front, ...targetMembers];
    order.forEach((c, i) => {
      c.groupId = gid;
      c.stack = i;
      c.layer = anchor.layer;
      c.tx = anchor.tx;
      c.ty = anchor.ty;
    });
    this.bringToFront(order);
    this.syncGroupState();
    this.toast(`Stacked · ${order.length} cards`);
  }

  /* groups: select / browse / expand ------------------------------------ */

  selectGroup(gid: string) {
    if (this.membersOf(gid).length < 2) return;
    this.selectedGroup = gid;
    this.setActive(null);
    this.bringToFront(this.membersOf(gid));
    this.toast("Group selected · fist it again for the next card · index + middle + ring fingers to expand");
    this.dirty = true;
  }

  clearSelection() {
    if (this.expanded) this.collapse();
    this.selectedGroup = null;
    this.multi.clear();
    this.dirty = true;
  }

  /** deselect everything: typing card, selected stack and multi-selection */
  clearAllSelection() {
    this.setActive(null);
    this.clearSelection();
  }

  /* multi-selection ------------------------------------------------------ */

  /** Add / remove one card (or its whole collapsed stack) from the multi-selection. */
  toggleMulti(card: Card) {
    // whatever was selected before becomes part of the selection
    if (this.multi.size === 0) {
      if (this.activeId) this.multi.add(this.activeId);
      if (this.selectedGroup && !this.expanded) for (const m of this.membersOf(this.selectedGroup)) this.multi.add(m.id);
    }
    this.setActive(null);
    if (!this.expanded) this.selectedGroup = null;
    const unit = card.groupId && !this.isExpandedMember(card) ? this.membersOf(card.groupId) : [card];
    const on = unit.every((u) => this.multi.has(u.id));
    for (const u of unit) {
      if (on) this.multi.delete(u.id);
      else this.multi.add(u.id);
    }
    this.dirty = true;
  }

  /** cards in the multi-selection, grouped into units (a stack counts once) */
  private multiUnits(): Card[][] {
    const seen = new Set<string>();
    const units: Card[][] = [];
    for (const id of this.multi) {
      const c = this.card(id);
      if (!c || seen.has(id)) continue;
      const unit = c.groupId ? this.membersOf(c.groupId) : [c];
      for (const u of unit) seen.add(u.id);
      units.push(unit);
    }
    return units;
  }

  deleteSelected() {
    const ids = [...this.multi];
    if (!ids.length) return;
    this.deleteCards(ids);
    this.toast(ids.length > 1 ? `Deleted ${ids.length} cards` : "Card deleted");
  }

  /** Merge the multi-selection into one stack. */
  stackSelected() {
    const units = this.multiUnits();
    if (units.length < 2) {
      this.toast("Select at least two cards to stack them");
      return;
    }
    // the card that is most in front stays where it is, the others slide underneath it
    const topUnit = units.slice().sort((a, b) => b[0].z - a[0].z)[0];
    const target = topUnit[0];
    const dragged = units.filter((u) => u !== topUnit).flat();
    this.multi.clear();
    this.merge(dragged, target);
    this.touch();
  }

  toggleSelectGroup(gid: string) {
    if (this.selectedGroup === gid) this.clearSelection();
    else this.selectGroup(gid);
  }

  /** dir 1 = next card comes up, -1 = previous */
  cycle(gid: string, dir: 1 | -1) {
    if (this.expanded?.gid === gid) return;
    const m = this.membersOf(gid);
    if (m.length < 2) return;
    if (dir === 1) {
      const front = m[0];
      for (let i = 1; i < m.length; i++) m[i].stack = i - 1;
      front.stack = m.length - 1;
    } else {
      const back = m[m.length - 1];
      for (let i = 0; i < m.length - 1; i++) m[i].stack = i + 1;
      back.stack = 0;
    }
    this.bringToFront(m);
    this.touch();
  }

  insideFrame(wx: number, wy: number): boolean {
    const f = this.expanded?.frame;
    if (!f) return false;
    return wx >= f.x && wx <= f.x + f.w && wy >= f.y && wy <= f.y + f.h;
  }

  toggleExpand() {
    const gid = this.selectedGroup;
    if (!gid) return;
    if (this.expanded) this.collapse();
    else this.expandGroup(gid);
  }

  private expandGroup(gid: string) {
    const m = this.membersOf(gid);
    if (m.length < 2) return;
    const anchor = m[0];
    const c = this.worldOf(this.W / 2, this.H / 2);
    const gap = 26;
    // every other foreground card makes room by moving to a side; background cards are hidden
    const others = this.asideUnits(gid);
    const availW = (this.W / this.view.zoom) * (others.length ? 0.6 : 0.86);
    const wMax = Math.max(...m.map((x) => x.w));
    const hMax = Math.max(...m.map((x) => x.h));
    const perRow = Math.max(1, Math.min(m.length, Math.floor((availW + gap) / (wMax + gap))));
    const rows = Math.ceil(m.length / perRow);
    const totalW = perRow * wMax + (perRow - 1) * gap;
    const totalH = rows * hMax + (rows - 1) * gap;
    const pad = 44;
    const frame = { x: c.x - totalW / 2 - pad, y: c.y - totalH / 2 - pad, w: totalW + pad * 2, h: totalH + pad * 2 };
    this.expanded = { gid, ax: anchor.tx, ay: anchor.ty, layer: anchor.layer, frame, aside: [] };
    m.forEach((card, i) => {
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      const inRow = Math.min(perRow, m.length - row * perRow);
      const rowW = inRow * wMax + (inRow - 1) * gap;
      card.layer = "fg";
      card.tx = c.x - rowW / 2 + col * (wMax + gap) + wMax / 2;
      card.ty = c.y - totalH / 2 + row * (hMax + gap) + hMax / 2;
    });
    this.expanded.aside = this.moveAside(others, frame);
    this.bringToFront(m);
    this.toast("Group expanded · drop a card outside the frame to remove it");
    this.dirty = true;
  }

  /** the other foreground cards, a stack counting as one unit */
  private asideUnits(gid: string): Card[][] {
    const seen = new Set<string>();
    const out: Card[][] = [];
    for (const c of this.cards) {
      if (c.groupId === gid || c.layer !== "fg" || c.dragging || seen.has(c.id)) continue;
      const unit = c.groupId ? this.membersOf(c.groupId) : [c];
      for (const u of unit) seen.add(u.id);
      out.push(unit);
    }
    return out;
  }

  /** Lines the given cards up in columns to the left and right of the frame so nothing overlaps. */
  private moveAside(units: Card[][], frame: Frame): Aside[] {
    const aside: Aside[] = [];
    if (!units.length) return aside;
    const gap = 36;
    const top = this.worldOf(0, 0).y + 76;
    const bottom = this.worldOf(this.W, this.H).y - 24;
    const cx = frame.x + frame.w / 2;
    const size = (u: Card[]) => {
      const extra = Math.min(u.length - 1, 5);
      return { w: u[0].w + extra * GROUP_DX, h: u[0].h + extra * GROUP_DY, ex: extra * GROUP_DX };
    };
    const colW = Math.max(...units.map((u) => size(u).w));
    const byY = (a: Card[], b: Card[]) => a[0].ty - b[0].ty;
    const left = units.filter((u) => u[0].tx < cx).sort((a, b) => b[0].tx - a[0].tx);
    const right = units.filter((u) => u[0].tx >= cx).sort((a, b) => a[0].tx - b[0].tx);
    // keep both sides about equally full: the unit closest to the middle changes sides
    while (left.length > right.length + 1) right.unshift(left.shift() as Card[]);
    while (right.length > left.length + 1) left.unshift(right.shift() as Card[]);
    const put = (list: Card[][], dir: -1 | 1) => {
      let col = 0;
      let y = top;
      for (const u of list.sort(byY)) {
        const sz = size(u);
        if (y > top && y + sz.h > bottom) {
          col++;
          y = top;
        }
        const xc =
          dir < 0
            ? frame.x - gap - colW / 2 - col * (colW + gap)
            : frame.x + frame.w + gap + colW / 2 + col * (colW + gap);
        const nx = xc - sz.ex / 2;
        const ny = y + u[0].h / 2;
        for (const c of u) {
          aside.push({ id: c.id, ox: c.tx, oy: c.ty, nx, ny });
          c.tx = nx;
          c.ty = ny;
        }
        y += sz.h + gap;
      }
    };
    put(left, -1);
    put(right, 1);
    return aside;
  }

  collapse() {
    const ex = this.expanded;
    if (!ex) return;
    const m = this.membersOf(ex.gid).sort((a, b) => (Math.abs(a.ty - b.ty) > 120 ? a.ty - b.ty : a.tx - b.tx));
    m.forEach((c, i) => {
      c.stack = i;
      c.layer = ex.layer;
      c.tx = ex.ax;
      c.ty = ex.ay;
    });
    this.releaseExpanded();
    this.bringToFront(m);
    this.toast("Group collapsed");
    this.touch();
  }

  /** Ends the expanded state: the cards that moved aside go back (unless you moved them yourself). */
  private releaseExpanded() {
    const ex = this.expanded;
    if (!ex) return;
    for (const a of ex.aside) {
      const c = this.card(a.id);
      if (c && Math.abs(c.tx - a.nx) < 2 && Math.abs(c.ty - a.ny) < 2) {
        c.tx = a.ox;
        c.ty = a.oy;
      }
    }
    this.expanded = null;
    this.dirty = true;
  }

  /**
   * Tidy up: every card top-aligned in a row with some space between them (foreground first, the background
   * cards in their own rows below) and the view zooms to fit all of them.
   */
  arrangeAll() {
    if (this.expanded) this.collapse();
    if (!this.cards.length) return;
    interface Unit {
      cards: Card[];
      s: number;
      w: number;
      h: number;
    }
    const seen = new Set<string>();
    const fg: Unit[] = [];
    const bg: Unit[] = [];
    for (const c of this.cards) {
      if (seen.has(c.id)) continue;
      const cards = c.groupId ? this.membersOf(c.groupId) : [c];
      for (const u of cards) seen.add(u.id);
      const a = cards[0];
      const s = this.scaleOf(a.layer);
      const extra = Math.min(cards.length - 1, 5);
      (a.layer === "fg" ? fg : bg).push({ cards, s, w: (a.w + extra * GROUP_DX) * s, h: (a.h + extra * GROUP_DY) * s });
    }
    // reading order: top to bottom, then left to right
    const reading = (a: Unit, b: Unit) =>
      Math.round(a.cards[0].ty / 240) - Math.round(b.cards[0].ty / 240) || a.cards[0].tx - b.cards[0].tx;
    fg.sort(reading);
    bg.sort(reading);

    const GAP_X = 44;
    const GAP_Y = 56;
    const SECTION = 96;
    const flow = (units: Unit[], cols: number) => {
      const pos: { u: Unit; x: number; y: number }[] = [];
      let y = 0;
      let w = 0;
      for (let i = 0; i < units.length; i += cols) {
        const row = units.slice(i, i + cols);
        let x = 0;
        for (const u of row) {
          pos.push({ u, x, y });
          x += u.w + GAP_X;
        }
        w = Math.max(w, x - GAP_X);
        y += Math.max(...row.map((u) => u.h)) + GAP_Y;
      }
      return { pos, w, h: units.length ? y - GAP_Y : 0 };
    };
    const build = (cols: number) => {
      const a = flow(fg, cols);
      const b = flow(bg, cols);
      const gapSec = a.h && b.h ? SECTION : 0;
      const w = Math.max(a.w, b.w);
      const h = a.h + gapSec + b.h;
      const zoom = clamp(Math.min((this.W * 0.92) / w, (this.H * 0.8) / h), 0.25, 1);
      return { a, b, w, h, gapSec, zoom };
    };
    // one row if it stays readable, otherwise as few rows as it takes
    const maxCols = Math.max(fg.length, bg.length, 1);
    let best = build(maxCols);
    for (let c = maxCols - 1; c >= 1 && best.zoom < 0.45; c--) {
      const t = build(c);
      if (t.zoom > best.zoom) best = t;
    }

    let ox = Infinity;
    let oy = Infinity;
    for (const u of [...fg, ...bg]) {
      const a = u.cards[0];
      ox = Math.min(ox, a.tx - (a.w * u.s) / 2);
      oy = Math.min(oy, a.ty - (a.h * u.s) / 2);
    }
    const put = (list: { u: Unit; x: number; y: number }[], offY: number) => {
      for (const { u, x, y } of list) {
        const a = u.cards[0];
        const tx = ox + x + (a.w * u.s) / 2;
        const ty = oy + offY + y + (a.h * u.s) / 2;
        for (const c of u.cards) {
          c.tx = tx;
          c.ty = ty;
        }
      }
    };
    put(best.a.pos, 0);
    put(best.b.pos, best.a.h + best.gapSec);

    const z = best.zoom;
    this.viewAnim = { zoom: z, panX: this.W / 2 - z * (ox + best.w / 2), panY: this.H * 0.54 - z * (oy + best.h / 2) };
    this.toast("Cards tidied up");
    this.touch();
  }

  /* ------------------------------------------------------------------ */
  /* virtual keyboard                                                    */
  /* ------------------------------------------------------------------ */

  keyboard(): KeyboardGeom {
    const key = `${this.W}x${this.H}:${this.kbLang}:${this.kbShift}`;
    if (!this.kbGeom || this.kbGeomKey !== key) {
      this.kbGeom = buildKeyboard(this.W, this.H, this.kbLang, this.kbShift);
      this.kbGeomKey = key;
    }
    return this.kbGeom;
  }

  private sfx(k: Sfx) {
    this.sound?.(k);
  }

  /* ------------------------------------------------------------------ */
  /* text caret + voice capture                                          */
  /* ------------------------------------------------------------------ */

  /** true while the keyboard or voice capture is on: the screen is about typing into one card */
  get typing(): boolean {
    return this.kbOpen || this.voiceOn;
  }

  /** the caret of the card being typed in; a card that has just become active starts with it at the end */
  private caretPos(c: Card): number {
    const n = cpLen(c.text);
    if (this.caretFor !== c.id) {
      this.caretFor = c.id;
      this.caret = n;
      this.selAnchor = null;
    }
    if (this.caret > n) this.caret = n;
    if (this.caret < 0) this.caret = 0;
    return this.caret;
  }

  /** caret index to draw for a card (-1 = this card is not being typed in) */
  caretOf(id: string): number {
    const c = id === this.activeId ? this.card(id) : undefined;
    return c ? this.caretPos(c) : -1;
  }

  /** where each character of the active card sits (reported by the card whenever its text is laid out) */
  setCaretLayout(l: CaretLayout | null) {
    this.caretLayout = l;
  }

  /** replaces characters [p, p+removed) of a card's text by `ins`, keeping its highlights where they belong */
  private applyEdit(c: Card, p: number, removed: number, ins: string[]) {
    const chars = Array.from(c.text);
    chars.splice(p, removed, ...ins);
    c.text = chars.join("");
    if (c.marks.length) {
      c.marks = mergeMarks(c.marks.map((m) => shiftMark(m, p, removed, ins.length)).filter((m): m is [number, number] => !!m));
    }
    this.touch();
  }

  /** the selected range [from, to) of the card being typed in, or null when nothing is selected */
  selRange(): [number, number] | null {
    const c = this.activeCard;
    if (!c || this.selAnchor === null) return null;
    const n = cpLen(c.text);
    const a = Math.min(Math.max(this.selAnchor, 0), n);
    const b = this.caretPos(c);
    return a === b ? null : [Math.min(a, b), Math.max(a, b)];
  }

  /** the text box reports a selection of its own (mouse, physical keyboard) */
  setNativeSelection(id: string, start: number, end: number) {
    const c = this.card(id);
    if (!c || id !== this.activeId) return;
    const n = cpLen(c.text);
    const a = Math.min(Math.max(start, 0), n);
    const b = Math.min(Math.max(end, 0), n);
    this.caretFor = id;
    if (a === b) {
      if (this.selAnchor === null && this.caret === a) return;
      this.selAnchor = null;
      this.caret = a;
    } else {
      const r = this.selRange();
      if (r && r[0] === a && r[1] === b) return;
      this.selAnchor = a;
      this.caret = b;
    }
    this.dirty = true;
  }

  /** typed / dictated / pasted text goes in at the cursor, replacing the selection if there is one */
  insertAtCaret(s: string): void {
    const c = this.activeCard;
    if (!c || !s) return;
    const here = this.caretPos(c);
    const [from, to] = this.selRange() ?? [here, here];
    const ins = Array.from(s);
    this.applyEdit(c, from, to - from, ins);
    this.caret = from + ins.length;
    this.selAnchor = null;
    this.closeMenu();
  }

  deleteBack(): void {
    const c = this.activeCard;
    if (!c) return;
    const sel = this.selRange();
    if (sel) {
      this.applyEdit(c, sel[0], sel[1] - sel[0], []);
      this.caret = sel[0];
      this.selAnchor = null;
      this.closeMenu();
      return;
    }
    const pos = this.caretPos(c);
    if (pos <= 0) return;
    this.applyEdit(c, pos - 1, 1, []);
    this.caret = pos - 1;
    this.closeMenu();
  }

  private copyText(text: string) {
    this.clipText = text;
    this.clipboard?.write(text);
  }

  /** Highlight the selection with the marker — or take the marker off if all of it is highlighted already */
  private toggleHighlight(c: Card, r: [number, number]) {
    const covered = c.marks.some((m) => m[0] <= r[0] && m[1] >= r[1]);
    if (covered) {
      const out: [number, number][] = [];
      for (const [x, y] of c.marks) {
        if (y <= r[0] || x >= r[1]) out.push([x, y]);
        else {
          if (x < r[0]) out.push([x, r[0]]);
          if (y > r[1]) out.push([r[1], y]);
        }
      }
      c.marks = out;
      this.toast("Highlight removed");
    } else {
      c.marks = mergeMarks([...c.marks, [r[0], r[1]]]);
      this.toast("Highlighted");
    }
    this.touch();
  }

  /** what the clipboard holds: the system clipboard when we may read it quietly, otherwise what was copied here */
  async paste() {
    const c0 = this.activeCard;
    if (!c0) return;
    let text: string | null = null;
    try {
      text = (await this.clipboard?.read(false)) ?? null;
    } catch {
      /* not allowed without asking */
    }
    if (!text) text = this.clipText || null;
    if (!text) {
      try {
        text = (await this.clipboard?.read(true)) ?? null; // last resort: this may ask for permission
      } catch {
        /* refused */
      }
    }
    const c = this.activeCard;
    if (!c || c.id !== c0.id) return;
    if (!text) {
      this.toast("Nothing to paste");
      return;
    }
    this.insertAtCaret(text);
    this.toast("Pasted");
    this.dirty = true;
  }

  closeMenu() {
    if (!this.menu && !this.menuHover) return;
    this.menu = null;
    this.menuHover = null;
    this.menuMemo = null;
    this.menuAway = 0;
    this.dirty = true;
  }

  /** where the menu sits, in screen pixels: above the selection (below it when there is no room) */
  menuGeom(): MenuGeom | null {
    const m = this.menu;
    const c = this.activeCard;
    const lay = this.caretLayout;
    if (!m || !c || !lay || lay.id !== c.id) return null;
    const r = this.selRange();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    if (r) {
      for (let i = r[0]; i < r[1] && i < lay.x.length; i++) {
        minX = Math.min(minX, lay.x[i]);
        maxX = Math.max(maxX, lay.x[i] + lay.w[i]);
        minY = Math.min(minY, lay.y[i]);
        maxY = Math.max(maxY, lay.y[i] + lay.h[i]);
      }
    } else {
      const xy = caretXY(lay, this.caretPos(c));
      if (!xy) return null;
      minX = maxX = xy.x;
      minY = xy.y;
      maxY = xy.y + xy.h;
    }
    if (!Number.isFinite(minX)) return null;
    const p = this.place(c);
    const sx = (lx: number) => this.view.panX + this.view.zoom * (p.cx + (lx - c.w / 2) * p.s);
    const sy = (ly: number) => this.view.panY + this.view.zoom * (p.cy + (ly - c.h / 2) * p.s);
    const covered = !!r && c.marks.some((mk) => mk[0] <= r[0] && mk[1] >= r[1]);
    const list: { id: MenuId; label: string }[] =
      m.kind === "sel"
        ? [
            { id: "hl", label: covered ? "Unmark" : "Highlight" },
            { id: "copy", label: "Copy" },
            { id: "cut", label: "Cut" },
            { id: "paste", label: "Paste" },
          ]
        : [{ id: "paste", label: "Paste" }];
    const IW = 104;
    const IH = 54;
    const GAP = 8;
    const PAD = 10;
    const w = list.length * IW + (list.length - 1) * GAP + PAD * 2;
    const h = IH + PAD * 2;
    const x = clamp(sx((minX + maxX) / 2) - w / 2, 8, this.W - w - 8);
    let y = sy(minY) - h - 16;
    if (y < 72) y = sy(maxY) + 16;
    if (this.kbOpen) y = Math.min(y, this.keyboard().y - h - 10);
    y = clamp(y, 8, this.H - h - 8);
    return {
      x,
      y,
      w,
      h,
      items: list.map((it, i) => ({ ...it, x: x + PAD + i * (IW + GAP), y: y + PAD, w: IW, h: IH })),
    };
  }

  menuItemAt(sx: number, sy: number): MenuItem | null {
    const g = this.menuGeom();
    if (!g) return null;
    for (const it of g.items) {
      if (sx >= it.x - 4 && sx <= it.x + it.w + 4 && sy >= it.y - 4 && sy <= it.y + it.h + 4) return it;
    }
    return null;
  }

  menuAct(id: MenuId) {
    const c = this.activeCard;
    if (!c) {
      this.closeMenu();
      return;
    }
    const r = this.selRange();
    const picked = r ? Array.from(c.text).slice(r[0], r[1]).join("") : "";
    switch (id) {
      case "hl":
        if (r) {
          this.toggleHighlight(c, r);
          this.selAnchor = null;
        }
        break;
      case "copy":
        if (r) {
          this.copyText(picked);
          this.toast("Copied");
        }
        break;
      case "cut":
        if (r) {
          this.copyText(picked);
          this.applyEdit(c, r[0], r[1] - r[0], []);
          this.caret = r[0];
          this.selAnchor = null;
          this.toast("Cut");
        }
        break;
      case "paste":
        void this.paste();
        break;
    }
    this.sfx(id === "cut" ? "back" : "key");
    this.closeMenu();
    this.dirty = true;
  }

  private updateMenu(now: number) {
    const m = this.menu;
    if (!m) {
      if (this.menuHover) {
        this.menuHover = null;
        this.dirty = true;
      }
      return;
    }
    if (!this.typing || !this.activeCard || (m.kind === "sel" && !this.selRange()) || now > m.until) {
      this.closeMenu();
      return;
    }
    let hov: MenuId | null = null;
    for (const t of this.tracks) {
      const it = this.menuItemAt(t.cur.x, t.cur.y);
      if (it) hov = it.id;
    }
    if (hov) this.menuMemo = { id: hov, at: now };
    if (hov !== this.menuHover) {
      this.menuHover = hov;
      this.dirty = true;
    }
  }

  /** a point on the screen -> card pixels of the card being typed in */
  private cardLocal(c: Card, sx: number, sy: number): XY {
    const p = this.place(c);
    const w = this.worldOf(sx, sy);
    const dx = w.x - p.cx;
    const dy = w.y - p.cy;
    const cos = Math.cos(-p.rot);
    const sin = Math.sin(-p.rot);
    return { x: (dx * cos - dy * sin) / p.s + c.w / 2, y: (dx * sin + dy * cos) / p.s + c.h / 2 };
  }

  private overText(c: Card, l: XY): boolean {
    return l.x > -24 && l.x < c.w + 24 && l.y > 12 && l.y < c.h + 24;
  }

  /**
   * The main hand's index finger moves the cursor: the character boundary nearest to the fingertip. It has to
   * point at the same place for two frames in a row, so a flicker of the fingertip does not make it jump.
   */
  private pointCaret(t: Track): boolean {
    const c = this.activeCard;
    const lay = this.caretLayout;
    if (!c || !lay || lay.id !== c.id) return false;
    const l = this.cardLocal(c, t.tip.x, t.tip.y);
    if (!this.overText(c, l)) {
      this.caretPend = -1;
      return false;
    }
    const idx = caretAt(lay, l.x, l.y);
    if (idx === this.caretPend) this.caretPendN++;
    else {
      this.caretPend = idx;
      this.caretPendN = 1;
    }
    if (this.caretPendN >= 2 && (idx !== this.caretPos(c) || this.selAnchor !== null)) {
      this.caret = idx;
      this.caretFor = c.id;
      this.selAnchor = null;
      this.dirty = true;
    }
    return true;
  }

  /** a pinch that starts on the card's text begins a text selection */
  private beginTextSelect(t: Track, now: number): boolean {
    const c = this.activeCard;
    const lay = this.caretLayout;
    if (!c || !lay || lay.id !== c.id) return false;
    const l = this.cardLocal(c, t.sx, t.sy);
    if (!this.overText(c, l)) return false;
    const idx = caretAt(lay, l.x, l.y);
    this.closeMenu();
    this.selAnchor = idx;
    this.caret = idx;
    this.caretFor = c.id;
    t.grab = this.blankGrab("select", [], c, t, now);
    this.dirty = true;
    return true;
  }

  private dragSelect(p: Pointer) {
    const c = this.activeCard;
    const lay = this.caretLayout;
    if (!c || !lay || lay.id !== c.id) return;
    const l = this.cardLocal(c, p.sx, p.sy);
    const idx = caretAt(lay, l.x, l.y);
    if (idx !== this.caret) {
      this.caret = idx;
      this.caretFor = c.id;
      this.dirty = true;
    }
  }

  /** letting go of a selection brings up Highlight / Copy / Cut / Paste (a plain tap offers just Paste) */
  private endSelect() {
    if (this.selRange()) {
      this.menu = { kind: "sel", until: Infinity };
    } else {
      this.selAnchor = null;
      this.menu = { kind: "caret", until: this.lastNow + 3500 };
    }
    this.dirty = true;
  }

  toggleVoice() {
    if (this.voiceOn) this.stopVoice();
    else this.startVoice();
  }

  startVoice() {
    if (this.voiceOn) return;
    if (!this.activeCard) {
      this.toast("Select a card first (fist over it), then show the phone sign to dictate");
      return;
    }
    const ctl = this.voiceCtl;
    if (!ctl || !ctl.supported) {
      this.toast("Voice capture isn't supported in this browser — try Chrome, Edge or Safari");
      return;
    }
    this.voiceOn = true;
    this.voiceState = "asking";
    this.voiceNote = "";
    this.voiceInterim = "";
    this.voiceHearing = false;
    this.saveView();
    this.refocus();
    ctl.start(this.kbLang);
    this.dirty = true;
  }

  stopVoice() {
    if (!this.voiceOn) return;
    this.voiceOn = false;
    this.voiceState = "off";
    this.voiceInterim = "";
    this.voiceHearing = false;
    this.voiceCtl?.stop();
    this.restoreView();
    this.dirty = true;
  }

  /* the speech recogniser reports back through these */
  voiceStatus(state: VoiceState, note?: string) {
    if (state === "error") {
      this.voiceOn = false;
      this.voiceState = "off";
      this.voiceInterim = "";
      this.voiceHearing = false;
      this.toast(note ?? "Voice capture stopped");
      this.restoreView();
    } else if (this.voiceOn) {
      this.voiceState = state;
      if (note !== undefined) this.voiceNote = note;
    }
    this.dirty = true;
  }

  voiceInterimText(t: string) {
    if (t === this.voiceInterim) return;
    this.voiceInterim = t;
    this.dirty = true;
  }

  voiceHeard(on: boolean) {
    if (on === this.voiceHearing) return;
    this.voiceHearing = on;
    this.dirty = true;
  }

  /** A finished phrase: it goes in at the cursor, with a space on either side only where one is needed. */
  voiceFinal(raw: string) {
    const text = raw.trim();
    const c = this.activeCard;
    if (!text || !c || !this.voiceOn) return;
    const chars = Array.from(c.text);
    const here = this.caretPos(c);
    const [from, to] = this.selRange() ?? [here, here];
    const prev = chars[from - 1];
    const next = chars[to];
    const lead = prev !== undefined && !/\s/.test(prev) ? " " : "";
    const tail = next !== undefined && !/[\s.,;:!?،؛؟)\]]/.test(next) ? " " : "";
    this.insertAtCaret(lead + text + tail);
    if (tail) this.caret -= 1; // the cursor stays at the end of what was just said
    this.voiceInterim = "";
    this.sfx("key");
  }

  /** the phone sign (thumb + pinky) held with the main hand starts / stops voice capture */
  private phoneSign(t: Track, now: number) {
    if (t.role !== "main") return;
    const p = (now - t.stableSince) / PHONE_HOLD;
    t.hint = this.voiceOn ? "Stop voice" : this.activeId ? "Voice" : "Select a card first";
    if (t.phoneDone || !(this.voiceOn || this.activeId)) return;
    t.progress = p > 0.12 ? Math.min(1, p) : 0;
    if (p >= 1) {
      t.phoneDone = true;
      this.toggleVoice();
    }
  }

  toggleKeyboard() {
    if (this.kbOpen) this.closeKeyboard(true);
    else this.openKeyboard();
  }

  openKeyboard() {
    if (this.kbOpen) return;
    if (!this.activeCard) {
      this.toast("Select a card first (fist over it), then open the keyboard");
      return;
    }
    this.kbOpen = true;
    this.saveView();
    this.focusCard();
    this.toast("Keyboard on · pinch a key to type it");
    this.dirty = true;
  }

  /** Closes the keyboard, puts the view back and (by default) deselects the card. */
  closeKeyboard(deselect: boolean) {
    if (!this.kbOpen) return;
    this.kbOpen = false;
    this.kbShift = false;
    this.kbHover = new Set();
    if (deselect) this.setActive(null); // also ends voice capture, which restores the view
    if (this.voiceOn) this.focusVoice();
    else this.restoreView();
    this.dirty = true;
  }

  private saveView() {
    if (!this.savedView) this.savedView = { ...this.view };
  }

  /** puts the view back once neither typing mode is on any more */
  private restoreView() {
    if (this.savedView && !this.kbOpen && !this.voiceOn) {
      this.viewAnim = this.savedView;
      this.savedView = null;
    }
  }

  private refocus() {
    if (this.kbOpen) this.focusCard();
    else if (this.voiceOn) this.focusVoice();
  }

  /** voice capture without the keyboard: the card is centred and large enough to point at its text */
  private focusVoice() {
    const c = this.activeCard;
    if (!c) return;
    const s = this.scaleOf(c.layer);
    const z = clamp((this.H * 0.62) / (c.h * s), 0.5, 2.2);
    this.viewAnim = { zoom: z, panX: this.W / 2 - z * c.tx, panY: this.H * 0.54 - z * c.ty };
  }

  /**
   * Typewriter paper: the card slides up to the keyboard and the line being typed stays a little above the
   * keyboard's top edge. As lines are added the card is fed upwards; the rest of it disappears behind the keys.
   */
  private focusCard() {
    const c = this.activeCard;
    if (!c) return;
    const g = this.keyboard();
    const s = this.scaleOf(c.layer);
    const z = clamp((this.H / 800) * 1.5, 1.1, 2.4);
    // card-local y of the active line (header + padding + first line until the card reports the real one)
    const lineY = this.lineY && this.lineY.id === c.id ? this.lineY.y : 40 + (c.fontSize * 1.35) / 2;
    const targetY = g.y - 56;
    this.viewAnim = { zoom: z, panX: this.W / 2 - z * c.tx, panY: targetY - z * (c.ty - (c.h * s) / 2 + lineY * s) };
  }

  /** called by the card being typed in: where its active line is (card pixels) */
  setLineY(id: string, y: number) {
    if (this.lineY && this.lineY.id === id && Math.abs(this.lineY.y - y) < 0.5) return;
    this.lineY = { id, y };
    if (this.kbOpen && this.activeId === id) this.focusCard();
  }

  /** While the keyboard is on a fist types: main hand = space, second hand = backspace, both = switch language. */
  private kbFist(t: Track, now: number) {
    if (t.fistPaired) {
      // the other hand already took this fist as part of "both fists"
      t.fistPaired = false;
      return;
    }
    const card = this.activeCard;
    const other = this.tracks.find((x) => x !== t);
    if (other && other.stable === "fist" && now - other.fistAt < 700) {
      if (other.fistAt === now) {
        // both fists closed in the same moment: neither types, the language switches
        other.fistPaired = true;
      } else {
        // the other hand fisted a moment ago and already typed: take that back
        const u = this.kbUndo;
        if (u && u.by === other.id && card && now - u.t < 700 && card.text === u.after) {
          card.text = u.before;
          this.caret = u.caret;
          this.touch();
        }
        this.kbUndo = null;
      }
      this.toggleLang();
      return;
    }
    if (!card) return;
    const before = card.text;
    const caret0 = this.caretPos(card);
    this.pressKind(t.role === "main" ? "space" : "back", now);
    this.kbUndo = { t: now, by: t.id, before, after: card.text, caret: caret0 };
  }

  private typeChar(ch: string) {
    this.insertAtCaret(ch);
  }

  toggleLang() {
    this.kbLang = this.kbLang === "en" ? "fa" : "en";
    this.kbShift = false;
    this.sfx("lang");
    const fa = this.kbLang === "fa";
    if (this.voiceOn) {
      this.voiceInterim = "";
      this.voiceCtl?.setLang(this.kbLang);
    }
    this.toast(
      this.voiceOn && !this.kbOpen
        ? fa ? "گفتار فارسی · Farsi voice" : "English voice"
        : fa ? "کیبورد فارسی · Farsi keyboard" : "English keyboard",
    );
    this.dirty = true;
  }

  pressKey(id: string, now = performance.now()) {
    const k = this.keyboard().keys.find((x) => x.id === id);
    if (!k || !this.activeCard) return;
    this.kbFlash = { id, until: now + 170 };
    switch (k.kind) {
      case "char":
        this.typeChar(k.value);
        this.kbShift = false;
        this.sfx("key");
        break;
      case "space":
        this.typeChar(" ");
        this.sfx("space");
        break;
      case "enter":
        this.typeChar("\n");
        this.sfx("enter");
        break;
      case "back":
        this.deleteBack();
        this.sfx("back");
        break;
      case "shift":
        this.kbShift = !this.kbShift;
        this.sfx("shift");
        break;
      case "lang":
        this.toggleLang();
        break;
    }
    this.dirty = true;
  }

  /** presses the space / backspace / enter key (they exist on every page) */
  private pressKind(kind: "space" | "back" | "enter", now: number) {
    const k = this.keyboard().keys.find((x) => x.kind === kind);
    if (k) this.pressKey(k.id, now);
  }

  private updateKbHover() {
    if (!this.kbOpen) {
      if (this.kbHover.size) {
        this.kbHover = new Set();
        this.dirty = true;
      }
      return;
    }
    const g = this.keyboard();
    const hov = new Set<string>();
    for (const t of this.tracks) {
      const k = keyAt(g, t.cur.x, t.cur.y);
      if (k) hov.add(k.id);
    }
    if (hov.size !== this.kbHover.size || [...hov].some((id) => !this.kbHover.has(id))) {
      this.kbHover = hov;
      this.dirty = true;
    }
  }

  toggleDark() {
    this.dark = !this.dark;
    try {
      localStorage.setItem(DARK_KEY, this.dark ? "1" : "0");
    } catch {
      /* ignore */
    }
    this.toast(this.dark ? "Dark mode on" : "Dark mode off");
    this.dirty = true;
  }

  /* links ------------------------------------------------------------- */

  /** the cards joined to `id` through links, itself included */
  private component(id: string): string[] {
    const seen = new Set<string>([id]);
    const q = [id];
    while (q.length) {
      const x = q.pop() as string;
      for (const l of this.links) {
        const o = l.a === x ? l.b : l.b === x ? l.a : null;
        if (o && !seen.has(o)) {
          seen.add(o);
          q.push(o);
        }
      }
    }
    return [...seen];
  }

  /** a card that is no longer linked to anything goes back to the normal card colour */
  private refreshColor(id: string) {
    if (this.component(id).length === 1) {
      const c = this.card(id);
      if (c) c.color = COLORS.card;
    }
  }

  /** linked cards share one colour: the one a group already has, otherwise the next one in turn */
  private applyLinkColor(ca: string[], cb: string[]) {
    const colorOf = (ids: string[]) => ids.map((i) => this.card(i)?.color).find((c) => c && c !== COLORS.card);
    let color = colorOf(ca) ?? colorOf(cb);
    if (!color) color = LINK_COLORS[this.colorCursor++ % LINK_COLORS.length];
    for (const id of new Set([...ca, ...cb])) {
      const c = this.card(id);
      if (c) c.color = color;
    }
  }

  /** after a link is gone: loose cards turn plain again, and two groups that fell apart get their own colours */
  private unlinkColors(aId: string, bId: string) {
    this.refreshColor(aId);
    this.refreshColor(bId);
    const ca = this.component(aId);
    const cb = this.component(bId);
    if (ca.length > 1 && cb.length > 1 && !ca.includes(bId)) {
      const taken = this.card(aId)?.color;
      let color = LINK_COLORS[this.colorCursor++ % LINK_COLORS.length];
      if (color === taken) color = LINK_COLORS[this.colorCursor++ % LINK_COLORS.length];
      for (const id of cb) {
        const c = this.card(id);
        if (c) c.color = color;
      }
    }
  }

  /** boards saved while links had no colour: give every linked group its colour back */
  private recolorLinks() {
    const seen = new Set<string>();
    for (const l of this.links) {
      for (const id of [l.a, l.b]) {
        if (seen.has(id) || !this.card(id)) continue;
        const comp = this.component(id);
        comp.forEach((i) => seen.add(i));
        const coloured = comp.some((i) => {
          const c = this.card(i);
          return !!c && c.color !== COLORS.card;
        });
        if (!coloured && comp.length > 1) this.applyLinkColor(comp, comp);
      }
    }
  }

  /** adds a link between two cards (false if they were linked already) and colours them alike */
  private connect(aId: string, bId: string): boolean {
    if (this.links.some((l) => (l.a === aId && l.b === bId) || (l.a === bId && l.b === aId))) return false;
    const ca = this.component(aId);
    const cb = this.component(bId);
    this.links.push({ id: this.uid(), a: aId, b: bId });
    this.applyLinkColor(ca, cb);
    return true;
  }

  removeLink(id: string) {
    const l = this.links.find((x) => x.id === id);
    if (!l) return;
    this.links = this.links.filter((x) => x.id !== id);
    this.unlinkColors(l.a, l.b);
    this.toast("Unlinked");
    this.touch();
  }

  /** link two cards, or unlink them if they are linked already */
  toggleLink(aId: string, bId: string) {
    const l = this.links.find((x) => (x.a === aId && x.b === bId) || (x.a === bId && x.b === aId));
    if (l) {
      this.links = this.links.filter((x) => x !== l);
      this.unlinkColors(aId, bId);
      this.toast("Unlinked");
    } else {
      this.connect(aId, bId);
      this.toast("Linked · colours matched");
    }
    this.touch();
  }

  /* linked-cards view: only the linked cards, in order. Fist one card, then another, to link / unlink them ---- */

  get linkSource(): string | null {
    return this.linkView?.source ?? null;
  }

  toggleLinkView() {
    if (this.linkView) this.closeLinkView();
    else this.openLinkView();
  }

  openLinkView() {
    if (this.linkView || this.typing) return;
    const ids = new Set<string>();
    for (const l of this.links) {
      if (this.card(l.a) && this.card(l.b)) {
        ids.add(l.a);
        ids.add(l.b);
      }
    }
    if (!ids.size) {
      this.toast("No linked cards yet — pinch a card with each hand to link two of them");
      return;
    }
    if (this.expanded) this.collapse();
    this.clearAllSelection();
    // a stack moves as one, so the rest of it comes along
    for (const id of [...ids]) {
      const c = this.card(id);
      if (c?.groupId) for (const m of this.membersOf(c.groupId)) ids.add(m.id);
    }
    const origin = new Map<string, { tx: number; ty: number; layer: Layer }>();
    for (const id of ids) {
      const c = this.card(id) as Card;
      origin.set(id, { tx: c.tx, ty: c.ty, layer: c.layer });
    }
    this.linkView = { visible: ids, loose: new Set(), origin, source: null, savedView: { ...this.view } };
    this.layoutLinks();
    this.toast("Linked cards · edit them as usual · second-hand fist on two cards links or unlinks them");
    this.dirty = true;
  }

  closeLinkView() {
    const lv = this.linkView;
    if (!lv) return;
    this.linkView = null;
    for (const [id, o] of lv.origin) {
      const c = this.card(id);
      if (c) {
        c.tx = o.tx;
        c.ty = o.ty;
        c.layer = o.layer;
      }
    }
    this.viewAnim = lv.savedView;
    this.toast("Back to the board");
    this.touch();
  }

  /** fist on a card in the linked view: the first one is remembered, the second one is linked / unlinked with it */
  linkTap(c: Card) {
    const lv = this.linkView;
    if (!lv || !lv.visible.has(c.id)) return;
    if (!lv.source) {
      lv.source = c.id;
      this.toast("Now fist the card to link or unlink it with");
    } else if (lv.source === c.id) {
      lv.source = null;
    } else {
      const a = lv.source;
      lv.source = null;
      this.toggleLink(a, c.id);
      this.layoutLinks();
    }
    this.dirty = true;
  }

  /** linked groups, one row each (reading order), then the cards that have just been unlinked */
  private layoutLinks(fit = true) {
    const lv = this.linkView;
    if (!lv) return;
    for (const id of [...lv.visible]) if (!this.card(id)) lv.visible.delete(id);
    const unitOf = new Map<string, Card[]>();
    const units: Card[][] = [];
    for (const id of lv.visible) {
      if (unitOf.has(id)) continue;
      const c = this.card(id) as Card;
      const u = c.groupId ? this.membersOf(c.groupId) : [c];
      for (const m of u) unitOf.set(m.id, u);
      units.push(u);
    }
    const idx = new Map<Card[], number>();
    units.forEach((u, i) => idx.set(u, i));
    const uf = units.map((_, i) => i);
    const find = (i: number): number => (uf[i] === i ? i : (uf[i] = find(uf[i])));
    const linked = new Set<number>();
    for (const l of this.links) {
      const ua = unitOf.get(l.a);
      const ub = unitOf.get(l.b);
      if (!ua || !ub) continue;
      const i = idx.get(ua) as number;
      const j = idx.get(ub) as number;
      linked.add(i);
      linked.add(j);
      uf[find(i)] = find(j);
    }
    const from = (u: Card[]) => lv.origin.get(u[0].id) ?? { tx: u[0].tx, ty: u[0].ty, layer: u[0].layer };
    const order = (i: number, j: number) => {
      const a = from(units[i]);
      const b = from(units[j]);
      return Math.round(a.ty / 240) - Math.round(b.ty / 240) || a.tx - b.tx;
    };
    const byRoot = new Map<number, number[]>();
    units.forEach((_, i) => {
      if (!linked.has(i)) return;
      const r = find(i);
      byRoot.set(r, [...(byRoot.get(r) ?? []), i]);
    });
    const comps = [...byRoot.values()].map((g) => g.sort(order)).sort((a, b) => order(a[0], b[0]));
    const loose = units.map((_, i) => i).filter((i) => !linked.has(i)).sort(order);
    lv.loose = new Set(loose.flatMap((i) => units[i].map((c) => c.id)));

    const PER_ROW = 5;
    const GAP_X = 44;
    const GAP_ROW = 52;
    const GAP_COMP = 96;
    const size = (u: Card[]) => {
      const extra = Math.min(u.length - 1, 5);
      return { w: u[0].w + extra * GROUP_DX, h: u[0].h + extra * GROUP_DY };
    };
    const rows: { ids: number[]; gap: number }[] = [];
    const addRows = (list: number[]) => {
      for (let k = 0; k < list.length; k += PER_ROW) {
        rows.push({ ids: list.slice(k, k + PER_ROW), gap: rows.length === 0 ? 0 : k === 0 ? GAP_COMP : GAP_ROW });
      }
    };
    comps.forEach(addRows);
    if (loose.length) addRows(loose);

    let ox = Infinity;
    let oy = Infinity;
    for (const u of units) {
      const o = from(u);
      ox = Math.min(ox, o.tx - u[0].w / 2);
      oy = Math.min(oy, o.ty - u[0].h / 2);
    }
    let y = 0;
    let totalW = 0;
    for (const row of rows) {
      y += row.gap;
      let x = 0;
      let rowH = 0;
      for (const i of row.ids) {
        const u = units[i];
        const sz = size(u);
        const tx = ox + x + u[0].w / 2;
        const ty = oy + y + u[0].h / 2;
        for (const c of u) {
          c.tx = tx;
          c.ty = ty;
          c.layer = "fg";
        }
        x += sz.w + GAP_X;
        rowH = Math.max(rowH, sz.h);
      }
      totalW = Math.max(totalW, x - GAP_X);
      y += rowH;
    }
    const z = clamp(Math.min((this.W * 0.9) / Math.max(totalW, 1), (this.H * 0.72) / Math.max(y, 1), 1), 0.25, 1);
    if (fit) this.viewAnim = { zoom: z, panX: this.W / 2 - z * (ox + totalW / 2), panY: this.H * 0.52 - z * (oy + y / 2) };
    this.dirty = true;
  }

  /* view -------------------------------------------------------------- */

  zoomAt(sx: number, sy: number, factor: number) {
    this.viewAnim = null;
    const v = this.view;
    const z = clamp(v.zoom * factor, 0.25, 3);
    v.panX = sx - ((sx - v.panX) * z) / v.zoom;
    v.panY = sy - ((sy - v.panY) * z) / v.zoom;
    v.zoom = z;
    this.touch();
  }

  resetView() {
    this.viewAnim = null;
    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.touch();
  }

  /* ------------------------------------------------------------------ */
  /* grabbing / pinching                                                 */
  /* ------------------------------------------------------------------ */

  private blankGrab(kind: Grab["kind"], ids: string[], anchor: Card, p: Pointer, now: number): Grab {
    return {
      kind,
      ids,
      anchorId: anchor.id,
      offX: 0,
      offY: 0,
      offs: null,
      multi: false,
      startLayer: anchor.layer,
      pending: anchor.layer,
      baseDepth: p.depth,
      startedAt: now,
      startH: anchor.h,
      startY: 0,
      topY: 0,
      sx0: 0,
      sy0: 0,
      px0: 0,
      py0: 0,
    };
  }

  /** a pinch that started on empty canvas (pan or selection frame) */
  private voidGrab(kind: "pan" | "marquee", p: Pointer, now: number): Grab {
    return {
      kind,
      ids: [],
      anchorId: "",
      offX: 0,
      offY: 0,
      offs: null,
      multi: false,
      startLayer: "fg",
      pending: "fg",
      baseDepth: p.depth,
      startedAt: now,
      startH: 0,
      startY: 0,
      topY: 0,
      sx0: p.sx,
      sy0: p.sy,
      px0: this.view.panX,
      py0: this.view.panY,
    };
  }

  /** Pinching empty canvas: the main hand pans, the second hand draws a selection frame. */
  private beginVoid(p: Pointer, now: number) {
    if (p.role === "main") {
      p.grab = this.voidGrab("pan", p, now);
      this.dirty = true;
      return;
    }
    // a second hand that is busy linking / dragging with the other hand must not start a frame by accident
    if (this.otherMover(p)) return;
    p.grab = this.voidGrab("marquee", p, now);
    this.marquee = { x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy };
    this.marqueeHits = new Set();
    this.dirty = true;
  }

  private otherMover(p: Pointer): Pointer | undefined {
    return [...this.tracks, this.mouse].find((q) => q !== p && q.grab?.kind === "move");
  }

  private beginPinch(p: Pointer, now: number) {
    // while typing (keyboard or voice) a pinch either types a key or selects text: it never moves the board
    if (this.typing && p.id !== "mouse") {
      const t = p as Track;
      if (this.kbOpen) {
        // Press exactly the key that is lit: t.cur is the cursor as displayed (the index tip while pointing,
        // the pinch cursor otherwise), so what you aimed at is what gets pressed.
        const k = keyAt(this.keyboard(), t.cur.x, t.cur.y);
        if (k) {
          this.pressKey(k.id, now);
          return;
        }
      }
      this.beginTextSelect(t, now);
      return;
    }
    const w = this.worldOf(p.sx, p.sy);
    const hit = this.hitTest(w.x, w.y, { edges: true });
    // the linked-cards view keeps its order: the only thing a pinch does in there is resize a card
    if (this.linkView && (!hit || hit.part !== "edge")) return;
    if (!hit) {
      this.beginVoid(p, now);
      return;
    }
    const card = hit.card;

    // the bottom line of a card = height handle
    if (hit.part === "edge") {
      const g = this.blankGrab("resize", [card.id], card, p, now);
      g.startY = w.y;
      g.topY = card.ty - (card.h * this.scaleOf(card.layer)) / 2;
      p.grab = g;
      this.bringToFront([card]);
      this.dirty = true;
      return;
    }

    const other = this.otherMover(p);
    if (other?.grab) {
      if (other.grab.ids.includes(card.id)) return; // same stack: ignore second hand
      this.beginLink(other, p, card, now);
      return;
    }

    // pinching a card that belongs to the multi-selection moves the whole selection
    const asMulti = this.multi.size > 1 && this.multi.has(card.id);
    // in an expanded group every card is moved on its own
    const members = asMulti
      ? (this.cards.filter((c) => this.multi.has(c.id)) as Card[])
      : this.isExpandedMember(card)
        ? [card]
        : this.groupOf(card);
    const anchor = asMulti ? card : members[0];
    if (this.activeId && members.some((m) => m.id === this.activeId)) this.setActive(null);
    for (const m of members) {
      m.dragging = true;
      m.preview = m.layer;
    }
    this.bringToFront(members);
    const g = this.blankGrab(
      "move",
      members.map((m) => m.id),
      anchor,
      p,
      now,
    );
    g.offX = anchor.x - w.x;
    g.offY = anchor.y - w.y;
    if (asMulti) {
      g.multi = true;
      g.offs = {};
      for (const m of members) g.offs[m.id] = { x: m.x - w.x, y: m.y - w.y };
    }
    p.grab = g;
    this.dirty = true;
  }

  private beginLink(first: Pointer, second: Pointer, hitCard: Card, now: number) {
    const gx = first.grab as Grab;
    const cx = this.card(gx.anchorId);
    const cy = this.isExpandedMember(hitCard) ? hitCard : this.anchorOf(hitCard);
    if (!cx || cx.id === cy.id) return;

    const layerX = gx.pending;
    const layerY = cy.layer;
    let fixed: Card;
    let movable: Card;
    if (layerX !== layerY) {
      // the card on the foreground stays still
      if (layerX === "fg") {
        fixed = cx;
        movable = cy;
      } else {
        fixed = cy;
        movable = cx;
      }
    } else {
      // same layer: the first pinched card stays still
      fixed = cx;
      movable = cy;
    }

    // stop the first hand's drag where it is
    for (const id of gx.ids) {
      const m = this.card(id);
      if (!m) continue;
      m.dragging = false;
      m.layer = gx.pending;
      m.preview = null;
    }

    const created = this.connect(cx.id, cy.id);
    if (this.activeId === cx.id || this.activeId === cy.id) this.setActive(null);

    const sF = this.scaleOf(fixed.layer);
    const sM = this.scaleOf(movable.layer);
    const side = movable.tx >= fixed.tx ? 1 : -1;
    const tx = fixed.tx + side * ((fixed.w * sF) / 2 + 30 + (movable.w * sM) / 2);
    const ty = fixed.ty - (fixed.h * sF) / 2 + (movable.h * sM) / 2;
    const mm = this.isExpandedMember(movable) ? [movable] : this.groupOf(movable);
    for (const m of mm) {
      m.tx = tx;
      m.ty = ty;
    }
    this.bringToFront(mm);

    const ids = [cx.id, cy.id];
    first.grab = this.blankGrab("link", ids, cx, first, now);
    second.grab = this.blankGrab("link", ids, cy, second, now);
    this.toast(created ? "Cards linked · colours matched" : "Cards pulled together");
    this.touch();
  }

  private movePinch(p: Pointer, now: number) {
    const g = p.grab;
    if (!g || g.kind === "link") return;
    if (g.kind === "select") {
      this.dragSelect(p);
      return;
    }

    // main hand on empty canvas: the canvas follows the hand
    if (g.kind === "pan") {
      this.viewAnim = null;
      this.view.panX = g.px0 + (p.sx - g.sx0);
      this.view.panY = g.py0 + (p.sy - g.sy0);
      this.touch();
      return;
    }
    // second hand on empty canvas: draw the selection frame
    if (g.kind === "marquee") {
      this.marquee = { x0: g.sx0, y0: g.sy0, x1: p.sx, y1: p.sy };
      this.marqueeHits = this.cardsInFrame(this.marquee);
      this.dirty = true;
      return;
    }

    const w = this.worldOf(p.sx, p.sy);

    if (g.kind === "resize") {
      const c = this.card(g.anchorId);
      if (!c) return;
      const s = this.scaleOf(c.layer);
      c.h = clamp(g.startH + (w.y - g.startY) / s, MIN_H, MAX_H);
      c.ty = g.topY + (c.h * s) / 2;
      c.y = c.ty;
      this.dirty = true;
      return;
    }

    const members = g.ids.map((id) => this.card(id)).filter(Boolean) as Card[];
    for (const m of members) {
      const o = g.offs?.[m.id];
      m.tx = w.x + (o ? o.x : g.offX);
      m.ty = w.y + (o ? o.y : g.offY);
    }
    if (p.id !== "mouse" && now - g.startedAt < 300) g.baseDepth += (p.depth - g.baseDepth) * 0.25;
    const ratio = p.depth / g.baseDepth;
    let pend = g.pending;
    if (g.startLayer === "fg") {
      if (pend === "fg" && ratio > PUSH) pend = "bg";
      else if (pend === "bg" && ratio < PUSH_BACK) pend = "fg";
    } else {
      if (pend === "bg" && ratio < PULL) pend = "fg";
      else if (pend === "fg" && ratio > PULL_BACK) pend = "bg";
    }
    if (pend !== g.pending) {
      g.pending = pend;
      for (const m of members) m.preview = pend;
    }
    this.trashHot = this.inTrash(p.sx, p.sy);
    this.dirty = true;
  }

  private endPinch(p: Pointer) {
    const g = p.grab;
    p.grab = null;
    this.trashHot = false;
    if (!g) return;
    if (g.kind === "select") {
      this.endSelect();
      return;
    }
    if (g.kind === "marquee") {
      this.commitMarquee();
      return;
    }
    if (g.kind !== "move") {
      if (this.linkView && g.kind === "resize") this.layoutLinks(false); // a taller card: the rows follow
      this.touch();
      return;
    }
    const members = g.ids.map((id) => this.card(id)).filter(Boolean) as Card[];
    for (const m of members) {
      m.dragging = false;
      m.preview = null;
    }
    if (this.inTrash(p.sx, p.sy)) {
      this.deleteCards(g.ids);
      this.toast(members.length > 1 ? `Deleted ${members.length} cards` : "Card deleted");
      return;
    }

    // expanded group: the frame decides who is in the group
    const ex = this.expanded;
    if (ex && members.length === 1) {
      const c = members[0];
      const inside = this.insideFrame(c.tx, c.ty);
      if (c.groupId === ex.gid) {
        if (inside) {
          c.layer = "fg";
          this.bringToFront([c]);
          this.touch();
          return;
        }
        const gid = c.groupId;
        c.groupId = null;
        c.stack = 0;
        c.st = 0;
        this.normalizeGroup(gid);
        this.syncGroupState();
        this.toast("Card removed from the group");
      } else if (!c.groupId && inside) {
        c.groupId = ex.gid;
        c.stack = this.membersOf(ex.gid).length;
        c.st = 0;
        c.layer = "fg";
        this.bringToFront([c]);
        this.toast("Card added to the group");
        this.touch();
        return;
      }
    }

    for (const m of members) m.layer = g.pending;

    // a moved multi-selection stays a loose set of cards (use "Stack" to merge them)
    if (g.multi) {
      this.bringToFront(members);
      if (g.pending !== g.startLayer) {
        this.toast(g.pending === "bg" ? "Placed in the background" : "Placed in the foreground");
      }
      this.touch();
      return;
    }

    const w = this.worldOf(p.sx, p.sy);
    const filter = (c: Card) =>
      !g.ids.includes(c.id) && c.layer === g.pending && !(ex && c.groupId === ex.gid && this.expanded);
    let hit = this.hitTest(w.x, w.y, { filter, margin: 0 });
    if (!hit) {
      const a = this.card(g.anchorId);
      if (a) hit = this.hitTest(a.tx, a.ty, { filter, margin: 0 });
    }
    if (hit) this.merge(members, hit.card);
    else this.bringToFront(members);

    if (g.pending !== g.startLayer) {
      this.toast(g.pending === "bg" ? "Placed in the background" : "Placed in the foreground");
    }
    this.touch();
  }

  /* ------------------------------------------------------------------ */
  /* mouse / touch fallback                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Mouse press. On a card it starts a drag (or the height handle on the bottom line);
   * on empty canvas a plain drag pans (main hand) and a Shift-drag draws a frame (second hand).
   */
  pointerDown(sx: number, sy: number, now: number, second = false): MouseDownResult {
    const m = this.mouse;
    m.sx = sx;
    m.sy = sy;
    m.depth = 1;
    m.role = second ? "second" : "main";
    const w = this.worldOf(sx, sy);
    const hit = this.hitTest(w.x, w.y, { edges: true });
    this.beginPinch(m, now);
    if (!hit) return { type: "void" };
    return { type: "card", card: hit.card, part: hit.part, wasActive: this.activeId === hit.card.id };
  }

  /** Releases a selection frame: whatever it touched becomes the multi-selection. */
  private commitMarquee() {
    const m = this.marquee;
    const hits = this.marqueeHits;
    this.marquee = null;
    this.marqueeHits = new Set();
    this.dirty = true;
    if (!m) return;
    // a frame that is hardly a frame is just a tap on empty canvas: it must not change the selection
    if (Math.abs(m.x1 - m.x0) < MIN_FRAME && Math.abs(m.y1 - m.y0) < MIN_FRAME) return;
    this.setActive(null);
    if (!this.expanded) this.selectedGroup = null;
    // a frame adds to the selection, so frames and second-hand fists can be combined freely
    this.multi = new Set([...this.multi, ...hits]);
    const n = this.multi.size;
    if (hits.size) this.toast(`${n} card${n > 1 ? "s" : ""} selected · drag one to move them all`);
    else this.toast("Nothing in the frame");
  }

  pointerMove(sx: number, sy: number, now: number) {
    const m = this.mouse;
    m.sx = sx;
    m.sy = sy;
    if (m.grab) this.movePinch(m, now);
  }

  pointerUp() {
    if (this.mouse.grab) this.endPinch(this.mouse);
  }

  /** scroll while dragging flips layers; otherwise zooms */
  wheel(sx: number, sy: number, deltaY: number) {
    const m = this.mouse;
    if (m.grab?.kind === "move") {
      m.depth = m.grab.baseDepth * (deltaY > 0 ? 1.5 : 0.65);
      this.movePinch(m, performance.now());
      return;
    }
    this.zoomAt(sx, sy, Math.exp(-deltaY * 0.0015));
  }

  /** A click is the mouse version of pointing at a card. */
  clickCard(card: Card, wasActive: boolean) {
    this.pointCard(card, wasActive);
  }

  doubleClickCard(card: Card) {
    if (!card.groupId) return;
    if (this.expanded && this.expanded.gid !== card.groupId) this.clearSelection();
    if (this.selectedGroup !== card.groupId) {
      this.selectedGroup = card.groupId;
      this.setActive(null);
    }
    this.toggleExpand();
  }

  private pointCard(c: Card, wasActive?: boolean) {
    this.multi.clear();
    // inside the linked-cards view a stack is not selected as a stack: its front card is edited like any other
    if (this.linkView && c.groupId) {
      if (wasActive === undefined) this.toggleActive(c.id);
      else if (!wasActive) this.setActive(c.id);
      return;
    }
    if (c.groupId) {
      if (this.isExpandedMember(c)) {
        if (wasActive === undefined) this.toggleActive(c.id);
        else if (!wasActive) this.setActive(c.id);
      } else if (this.selectedGroup === c.groupId) {
        // fisting a selected stack again brings the next card up
        this.cycle(c.groupId, 1);
      } else {
        this.selectGroup(c.groupId);
      }
      return;
    }
    if (wasActive === undefined) this.toggleActive(c.id);
    else if (!wasActive) this.setActive(c.id);
    if (this.activeId === c.id && !this.expanded) this.selectedGroup = null;
  }

  /* ------------------------------------------------------------------ */
  /* hand tracks                                                         */
  /* ------------------------------------------------------------------ */

  private makeTrack(): Track {
    return {
      id: `hand${this.idc++}`,
      sx: 0,
      sy: 0,
      depth: 1,
      role: "main",
      grab: null,
      hint: "",
      lastSeen: 0,
      wx: 0,
      wy: 0,
      f: null,
      palm: newFilt(),
      tip: newFilt(),
      offN: { x: 0, y: 0 },
      pinch: { x: 0, y: 0 },
      cur: { x: 0, y: 0 },
      pinching: false,
      flip: 0,
      cand: "none",
      candN: 0,
      stable: "none",
      stableSince: 0,
      prevG: "none",
      pointAnchor: null,
      pointSince: 0,
      pointHandled: false,
      progress: 0,
      fistAt: 0,
      fistLock: 0,
      fistPaired: false,
      rockDone: false,
      dotDone: false,
      lastRockAt: 0,
      cross: 0,
      size: 0,
      pinchBase: 1,
      pinchPrev: 1,
      closeAt: 0,
      pinchMin: 1,
      pinchArmed: true,
      fistPending: false,
      fistPos: { x: 0, y: 0 },
      vic: null,
      ext: [false, false, false, false, false],
      sr: [1, 1, 1, 1],
      threeDone: false,
      phoneDone: false,
    };
  }

  private mapToScreen(mx: number, my: number): XY {
    const x = clamp((mx - REGION.x0) / (REGION.x1 - REGION.x0), 0, 1) * this.W;
    const y = clamp((my - REGION.y0) / (REGION.y1 - REGION.y0), 0, 1) * this.H;
    return { x, y };
  }

  private ingest(hands: RawHand[], aspect: number, now: number) {
    const items = hands.map((h) => ({ h, f: computeFeatures(h, aspect) }));
    const pairs: { d: number; i: number; t: Track }[] = [];
    items.forEach((it, i) => {
      for (const t of this.tracks) {
        const w = it.f.m[0];
        pairs.push({ d: Math.hypot((w.x - t.wx) * aspect, w.y - t.wy), i, t });
      }
    });
    pairs.sort((a, b) => a.d - b.d);
    const used = new Set<Track>();
    const assigned = new Map<number, Track>();
    for (const p of pairs) {
      if (p.d > 0.4) break;
      if (assigned.has(p.i) || used.has(p.t)) continue;
      assigned.set(p.i, p.t);
      used.add(p.t);
    }
    const fed: { t: Track; h: RawHand; f: HandFeatures; init: boolean }[] = [];
    items.forEach((it, i) => {
      let t = assigned.get(i);
      let init = false;
      if (!t) {
        t = this.makeTrack();
        // the first hand we see is the main hand; a newcomer is the second hand until the positions say otherwise
        t.role = this.tracks.some((x) => x.role === "main") ? "second" : "main";
        this.tracks.push(t);
        init = true;
      }
      t.wx = it.f.m[0].x;
      t.wy = it.f.m[0].y;
      fed.push({ t, h: it.h, f: it.f, init });
    });
    // roles must be settled before any hand starts a gesture
    this.assignRoles();
    for (const x of fed) this.feed(x.t, x.f, now, x.init);
  }

  /**
   * Who is the main hand? A single hand in view is always the main hand. With two hands it is the one on the
   * chosen side of the camera view (default: your right hand). Roles are sticky: they only swap once the hands
   * are clearly on the opposite sides, so they never flicker while the hands are close together.
   */
  private assignRoles() {
    const ts = this.tracks;
    if (ts.length === 0) return;
    if (ts.length === 1) {
      ts[0].role = "main";
      return;
    }
    const sorted = ts.slice().sort((a, b) => a.wx - b.wx);
    const left = sorted[0];
    const right = sorted[sorted.length - 1];
    const wanted = this.mainHand === "right" ? right : left;
    let main = ts.find((t) => t.role === "main") ?? wanted;
    if (main !== wanted && right.wx - left.wx > ROLE_MARGIN) main = wanted;
    for (const t of ts) t.role = t === main ? "main" : "second";
  }

  private feed(t: Track, f0: HandFeatures, now: number, init: boolean) {
    const dtc = init ? 33 : clamp(now - t.lastSeen, 8, 100);
    t.lastSeen = now;

    // Light smoothing of the finger-curl ratios plus a per-finger hysteresis: a single noisy frame can
    // no longer flip a finger (and with it the whole pose) back and forth around a threshold.
    const sr = init ? f0.r.slice() : f0.r.map((v, i) => t.sr[i] + (v - t.sr[i]) * 0.6);
    t.sr = sr;
    const f: HandFeatures = { ...f0, r: sr as [number, number, number, number] };
    t.f = f;
    t.cross = f.crossZ;
    // palm length in screen px (the camera region maps the image height onto the screen height)
    const sizePx = f.size * (this.H / (REGION.y1 - REGION.y0));
    t.size = init ? sizePx : t.size + (sizePx - t.size) * 0.3;
    if (init) t.ext = [...sr.map((v) => v > 1.52), f.thumbD > THUMB_OUT];
    else updateExt(t.ext, sr, f.thumbD);

    const m = f.m;
    const tp = this.mapToScreen(m[8].x, m[8].y);
    const pc = this.mapToScreen(
      (m[0].x + m[5].x + m[9].x + m[13].x + m[17].x) / 5,
      (m[0].y + m[5].y + m[9].y + m[13].y + m[17].y) / 5,
    );
    follow(t.tip, tp.x, tp.y, dtc, init);
    follow(t.palm, pc.x, pc.y, dtc, init);

    t.depth = init ? f.depth : t.depth + (f.depth - t.depth) * 0.35;

    // Stable cursor: the palm is rigid, so it doesn't move when the fingers close. The fingertip offset
    // (kept in hand-size units so it still scales if the hand moves toward / away from the lens) is only
    // updated while the hand is open and is frozen while the index finger curls in (pinch, fist) and while
    // pinching => the cursor doesn't slide when you pinch or make a fist.
    const dn = Math.max(t.depth, 1e-3);
    const rate = init ? 1 : t.pinching || f.r[0] < 1.5 ? 0 : f.pinchD > 0.85 ? 0.5 : 0.03;
    t.offN.x += ((t.tip.x - t.palm.x) / dn - t.offN.x) * rate;
    t.offN.y += ((t.tip.y - t.palm.y) / dn - t.offN.y) * rate;
    t.pinch.x = t.palm.x + t.offN.x * dn;
    t.pinch.y = t.palm.y + t.offN.y * dn;
    t.sx = t.pinch.x;
    t.sy = t.pinch.y;

    // ---- pinch (thumb + index) ----
    // The "wide open" distance is learned per hand, so the trigger fits the hand instead of a fixed number,
    // and a clear closing motion trips it early. Release uses a wider hysteresis so jitter cannot flap it.
    if (init) t.pinchBase = Math.max(0.4, f.pinchD);
    else if (!t.pinching && f.pinchD > 0.7 && f.r[0] > 1.4) t.pinchBase += (f.pinchD - t.pinchBase) * 0.05;
    const ratio = f.pinchD / Math.max(0.4, t.pinchBase);
    const vel = (f.pinchD - t.pinchPrev) / Math.max(dtc, 8);
    t.pinchPrev = f.pinchD;
    // An unpinch is the thumb and index parting from the tightest point of this pinch: it is a level, not a
    // motion, so it holds across the debounce instead of flickering back on the next frame. The hand never
    // has to open most of the way back up first, and the gap is far above landmark jitter, so it cannot flap.
    // pinchMin is where the fingers have been resting during this pinch: a slow average, NOT a minimum. As a
    // minimum, one frame in which the landmarks flickered closer made every normal reading afterwards look like
    // "the fingers are parting" and a held pinch (a frame-select drag, say) let go by itself.
    if (t.pinching) t.pinchMin += (ratio - t.pinchMin) * 0.12;
    const sep = ratio - t.pinchMin;
    // A closing motion, gentle enough that a relaxed pinch counts — the old 4-per-second threshold needed a
    // real snap, and after an unpinch it forced the hand to open wide before it could be seen again. Only a
    // genuinely closing distance refreshes this: a still hand must not keep the latch alive.
    if (vel < -CLOSE_VEL) t.closeAt = now;
    const closing = now - t.closeAt < 300 && vel < 0.002;
    // Ready for the next pinch once the fingers have been apart again (always true the first time round)
    if (!t.pinching && ratio > ARM_RATIO) t.pinchArmed = true;
    // The guard runs on the RAW finger values, not the smoothed ones: smoothing lags about a frame behind,
    // so on a fast trigger it still reports an open index while the hand has already closed into a fist.
    // A fist tucks the thumb (low thumbReach) and pulls the index tip in; a pinch sends the thumb out to
    // meet an index tip that is still well away from the wrist.
    const reaches = f0.r[0] > 0.9 && f0.thumbD > 0.38;
    // `want` = "should be pinching". A pinch holds until the thumb and index part from their tightest
    // point; it starts as soon as they are close together, either coming from apart or closing in.
    const want = t.pinching
      ? sep <= SEP_RATIO && ratio <= 0.7
      : reaches && ratio < PINCH_ON && (closing || t.pinchArmed);
    // a hand moving fast is tracked less reliably: ask for more agreeing frames before believing it let go
    const fast = Math.hypot(t.palm.vx, t.palm.vy) > 0.4;
    if (want === t.pinching) {
      t.flip = 0;
    } else if (++t.flip >= (want ? (ratio < 0.35 || vel < -0.01 ? 1 : 2) : fast ? 4 : 2)) {
      t.flip = 0;
      t.pinching = want;
      if (want) {
        t.pinchMin = ratio;
        t.pinchArmed = false;
        t.stable = "pinch";
        t.stableSince = now;
        this.beginPinch(t, now);
      } else {
        this.endPinch(t);
        // forget the closing motion: until the fingers part or the hand closes again there is no next pinch
        t.closeAt = 0;
        t.pinchArmed = false;
        t.stable = "none";
        t.stableSince = now;
        t.cand = "none";
        t.candN = 0;
      }
    }
    if (t.pinching) return;

    // ---- pose classification with debouncing ----
    const rawG = classify(f, t.ext);
    if (rawG === t.cand) t.candN++;
    else {
      t.cand = rawG;
      t.candN = 1;
    }
    if (t.candN >= 2 && t.stable !== rawG) {
      t.stable = rawG;
      t.stableSince = now;
    }
  }

  private pruneTracks(now: number) {
    this.tracks = this.tracks.filter((t) => {
      // a hand that is pinching gets a longer grace: at CPU speeds a few lost frames are far more than 280 ms
      if (now - t.lastSeen > (t.pinching || t.grab ? 800 : 280)) {
        t.pinching = false;
        if (t.grab) this.endPinch(t);
        this.dirty = true;
        return false;
      }
      return true;
    });
    // a hand that is left alone is the main hand
    if (this.tracks.length === 1) this.tracks[0].role = "main";
  }

  /** the connection whose round handle is at this world position */
  /**
   * A fist is a "click" at the hand's cursor.
   * Main hand: select a card (to type in it) or a stack (fist again = the next card), remove a connection,
   * or clear the selection on empty canvas. Second hand: add / remove cards from the multi-selection.
   * Both hands fisted together (keyboard closed) = dark mode.
   * While the keyboard is on, fists type instead (see kbFist).
   */
  private onFist(t: Track, now: number) {
    if (now < t.fistLock) return;
    const pos = { x: t.sx, y: t.sy };
    // the text menu is up: a fist on an option chooses it, a fist anywhere else closes the menu
    if (this.menu) {
      t.fistLock = now + 300;
      const g = this.menuGeom();
      const recent = this.menuHover ?? (this.menuMemo && now - this.menuMemo.at < 350 ? this.menuMemo.id : null);
      const it = this.menuItemAt(pos.x, pos.y) ?? g?.items.find((i) => i.id === recent) ?? null;
      if (it) this.menuAct(it.id);
      else this.closeMenu();
      return;
    }
    if (this.typing) {
      t.fistLock = now + 160;
      this.kbFist(t, now);
      return;
    }
    t.fistLock = now + 300;
    const other = this.tracks.find((x) => x !== t);
    // (in the linked-cards view two quick fists are two choices, not dark mode)
    if (other && !this.linkView) {
      // two hands in view: wait a moment to see whether both fist together
      if (other.fistPending && now - other.fistAt <= FIST_PAIR) {
        other.fistPending = false;
        this.toggleDark();
        return;
      }
      t.fistPending = true;
      t.fistPos = pos;
      return;
    }
    this.fistClick(t.role, pos);
  }

  private fistClick(role: Role, pos: XY) {
    const w = this.worldOf(pos.x, pos.y);
    if (this.linkView && role === "second") {
      // linked-cards view: the second hand's fists pick two cards to link / unlink; the main hand edits as usual
      const hit = this.hitTest(w.x, w.y, { margin: 4 });
      if (hit) this.linkTap(hit.card);
      else if (this.linkView.source) this.linkView.source = null;
      this.dirty = true;
      return;
    }
    if (role === "main") {
      const hit = this.hitTest(w.x, w.y, { margin: 4 });
      if (hit) this.pointCard(hit.card);
      else if (!this.insideFrame(w.x, w.y) && (this.activeId || this.selectedGroup || this.multi.size)) {
        this.clearAllSelection();
      }
    } else {
      const hit = this.hitTest(w.x, w.y, { margin: 4 });
      if (hit) this.toggleMulti(hit.card);
    }
    this.dirty = true;
  }

  private updateTrack(t: Track, now: number) {
    const g: Gesture = t.pinching ? "pinch" : t.stable;
    const kb = this.kbOpen;
    const typing = this.typing;

    // a fist that waited for a partner and found none
    if (t.fistPending && now - t.fistAt > FIST_PAIR) {
      t.fistPending = false;
      if (!typing) this.fistClick(t.role, t.fistPos);
    }
    // closing the hand into a fist = click
    if (g === "fist" && t.prevG !== "fist") {
      t.fistAt = now;
      this.onFist(t, now);
    }
    if (t.prevG === "rock" && g !== "rock") t.lastRockAt = now;
    t.prevG = g;

    if (g !== "point") {
      t.pointAnchor = null;
      t.pointHandled = false;
    }
    if (g !== "victory") t.vic = null;
    if (g !== "three") t.threeDone = false;
    if (g !== "rock") t.rockDone = false;
    if (g !== "pinky" && g !== "phone") t.dotDone = false;
    if (g !== "phone") t.phoneDone = false;
    t.progress = 0;
    t.hint = "";
    t.cur = g === "point" ? t.tip : t.pinch;

    switch (g) {
      case "pinch": {
        this.movePinch(t, now);
        const gr = t.grab;
        if (typing) t.hint = gr?.kind === "select" ? "Select text" : "";
        else if (!gr) t.hint = "Pinch";
        else if (gr.kind === "resize") t.hint = "Height";
        else if (gr.kind === "link") t.hint = "Linked";
        else if (gr.kind === "pan") t.hint = "Pan";
        else if (gr.kind === "marquee") t.hint = `Frame · ${this.marqueeHits.size}`;
        else {
          const layer = gr.pending === "bg" ? "Background" : "Foreground";
          t.hint = gr.multi ? `${gr.ids.length} cards · ${layer}` : layer;
        }
        break;
      }
      case "fist": {
        if (typing) t.hint = t.role === "main" ? "Space" : "Backspace";
        else t.hint = t.role === "main" ? "Select" : "Multi-select";
        break;
      }
      case "phone":
      case "pinky": {
        // not typing on the keyboard: the phone sign (thumb + pinky) starts / stops voice capture
        if (!kb && g === "phone") {
          this.phoneSign(t, now);
          break;
        }
        // dot (main hand) and enter (second hand) on the keyboard; while dictating only the dot
        if (!kb && !(this.voiceOn && t.role === "main")) break;
        const main = t.role === "main";
        t.hint = main ? "Dot" : "Enter";
        if (!t.dotDone && now - t.stableSince > 160 && (!main || now - t.lastRockAt > 700)) {
          t.dotDone = true;
          if (main) {
            this.typeChar(".");
            this.sfx("key");
          } else this.pressKind("enter", now);
        }
        break;
      }
      case "rock": {
        // main hand, index + pinky up: open the keyboard for the selected card; again = close it and deselect
        if (t.role !== "main") break;
        const p = (now - t.stableSince) / ROCK_HOLD;
        t.hint = kb ? "Close keyboard" : this.activeId ? "Keyboard" : "Select a card first";
        if (!t.rockDone && (kb || this.activeId)) {
          t.progress = p > 0.12 ? Math.min(1, p) : 0;
          if (p >= 1) {
            t.rockDone = true;
            t.lastRockAt = now;
            this.toggleKeyboard();
          }
        }
        break;
      }
      case "point": {
        if (typing) {
          // typing: over a key = it lights up (pinch types it); over the card = the main index moves the cursor
          if (kb && keyAt(this.keyboard(), t.tip.x, t.tip.y)) {
            t.hint = "Pinch to type";
            break;
          }
          if (t.role !== "main") break;
          if (this.menu) {
            const it = this.menuItemAt(t.tip.x, t.tip.y);
            if (it) {
              this.menuAway = 0;
              t.hint = `Fist · ${it.label}`;
              break;
            }
            if (this.menu.kind === "sel") {
              t.hint = "Fist to close";
              break; // the selection stays until a choice is made or the menu is closed
            }
            // The paste-only menu goes away once you have pointed elsewhere for a moment — not at once: curling
            // the finger into a fist swings the fingertip off the option, and the fist must still find it.
            if (!this.menuAway) this.menuAway = now;
            if (now - this.menuAway < 450) break;
            this.closeMenu();
          }
          t.hint = this.pointCaret(t) ? "Cursor" : "";
          break;
        }
        // index finger of the main hand, held still on empty canvas = new card at the fingertip
        if (t.role !== "main" || this.linkView) break;
        const w = this.worldOf(t.tip.x, t.tip.y);
        const a = t.pointAnchor;
        if (!a || Math.hypot(t.tip.x - a.x, t.tip.y - a.y) > POINT_MOVE) {
          t.pointAnchor = { x: t.tip.x, y: t.tip.y };
          t.pointSince = now;
          t.pointHandled = false;
        }
        if (this.hitTest(w.x, w.y, { margin: 4 })) {
          // something is already here: nothing to create
          t.pointSince = now;
          t.hint = "Fist to select";
          break;
        }
        if (t.pointHandled) break;
        t.hint = "New card";
        const p = (now - t.pointSince) / DWELL_CREATE;
        t.progress = Math.min(1, p);
        if (p >= 1) {
          t.pointHandled = true;
          if (now > this.spawnCooldown) {
            this.spawnCooldown = now + 1100;
            const c = this.addCard(t.tip.x, t.tip.y);
            if (c) this.toast("New card");
          }
        }
        break;
      }
      case "three": {
        // main hand: index + middle + ring held up. With a stack selected it expands it (again = collapse);
        // otherwise it opens the linked-cards view (again = back to the board)
        if (typing || t.role !== "main") break;
        const stack = !!this.selectedGroup && !this.linkView;
        const p = (now - t.stableSince) / THREE_HOLD;
        t.hint = stack ? (this.expanded ? "Collapse" : "Expand") : this.linkView ? "Close linked cards" : "Linked cards";
        if (!t.threeDone) {
          t.progress = p > 0.12 ? Math.min(1, p) : 0;
          if (p >= 1) {
            t.threeDone = true;
            if (stack) this.toggleExpand();
            else this.toggleLinkView();
          }
        }
        break;
      }
      case "victory": {
        if (typing) break;
        if (!t.vic) {
          const c = this.activeCard;
          t.vic = {
            mode: c ? "font" : "zoom",
            x: t.palm.x,
            y: t.palm.y,
            z0: this.view.zoom,
            px: this.view.panX,
            py: this.view.panY,
            size0: c?.fontSize ?? 0,
            id: c?.id ?? "",
          };
        }
        const a = t.vic;
        let dy = (a.y - t.palm.y) / this.H;
        dy = Math.sign(dy) * Math.max(0, Math.abs(dy) - 0.025);
        if (a.mode === "font") {
          const c = this.card(a.id);
          if (c) {
            const size = clamp(Math.round(a.size0 + dy * 70), MIN_FONT, MAX_FONT);
            if (size !== c.fontSize) {
              c.fontSize = size;
              this.touch();
            }
            t.hint = `Text size ${c.fontSize}px`;
          }
        } else {
          this.viewAnim = null;
          const target = clamp(a.z0 * Math.exp(dy * 2.8), 0.25, 3);
          const z = this.view.zoom + (target - this.view.zoom) * 0.25;
          this.view.zoom = z;
          this.view.panX = a.x - ((a.x - a.px) * z) / a.z0;
          this.view.panY = a.y - ((a.y - a.py) * z) / a.z0;
          t.hint = `Zoom ${Math.round(z * 100)}%`;
          this.touch();
        }
        break;
      }
      default:
        break;
    }
  }

  /** Both palms pressed against each other, held for 2 seconds = tidy up every card. */
  private updatePalms(now: number) {
    const ts = this.tracks;
    let ok = false;
    if (ts.length === 2 && !this.kbOpen && !this.linkView) {
      const [a, b] = ts;
      const relaxed = (t: Track) => !t.pinching && !t.grab && (t.stable === "open" || t.stable === "none");
      if (relaxed(a) && relaxed(b) && a.size > 40 && b.size > 40) {
        // palms pressed together: their centres sit about one palm's width apart, so anything beyond a
        // couple of hand lengths is just two hands being near each other
        const gap = Math.hypot(a.palm.x - b.palm.x, a.palm.y - b.palm.y);
        ok = gap < PALM_TOUCH * Math.max(a.size, b.size);
      }
    }
    if (ok) {
      this.palmLastOk = now;
      if (!this.palmSince) this.palmSince = now;
      const p = (now - this.palmSince) / PALM_HOLD;
      for (const t of ts) {
        t.hint = this.palmDone ? "Tidied up" : "Tidy up · hold";
        if (!this.palmDone) t.progress = p > 0.1 ? Math.min(1, p) : 0;
      }
      if (!this.palmDone && p >= 1) {
        this.palmDone = true;
        this.arrangeAll();
      }
    } else if (this.palmSince && now - this.palmLastOk > 350) {
      this.palmSince = 0;
      this.palmDone = false;
    }
  }

  /** which cards have a hand hovering over (or dragging) their bottom line */
  private updateEdgeHot() {
    const hot = new Set<string>();
    for (const p of [...this.tracks, this.mouse]) {
      if (p.grab?.kind === "resize") hot.add(p.grab.anchorId);
    }
    for (const t of this.tracks) {
      if (t.grab || t.pinching) continue;
      const w = this.worldOf(t.cur.x, t.cur.y);
      const h = this.hitTest(w.x, w.y, { edges: true });
      if (h?.part === "edge") hot.add(h.card.id);
    }
    if (hot.size !== this.edgeHot.size || [...hot].some((id) => !this.edgeHot.has(id))) {
      this.edgeHot = hot;
      this.dirty = true;
    }
  }

  /* ------------------------------------------------------------------ */
  /* frame step                                                          */
  /* ------------------------------------------------------------------ */

  step(now: number, hands: RawHand[] | null, aspect: number): boolean {
    const dt = clamp(now - (this.lastNow || now - 16), 1, 64);
    this.lastNow = now;
    if (hands) this.ingest(hands, aspect, now);
    this.pruneTracks(now);
    // stamp every fist that closes this frame first, so two hands closing together are seen as a pair
    for (const t of this.tracks) {
      if (!t.pinching && t.stable === "fist" && t.prevG !== "fist") t.fistAt = now;
    }
    for (const t of this.tracks) this.updateTrack(t, now);
    if (this.voiceOn && !this.activeCard) this.stopVoice();
    this.updateMenu(now);
    this.updatePalms(now);
    this.updateEdgeHot();
    this.updateKbHover();
    this.animate(dt, now);
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  private animate(dt: number, now: number) {
    let moving = false;
    const va = this.viewAnim;
    if (va) {
      const kv = 1 - Math.exp(-dt / 140);
      const v = this.view;
      v.zoom += (va.zoom - v.zoom) * kv;
      v.panX += (va.panX - v.panX) * kv;
      v.panY += (va.panY - v.panY) * kv;
      if (Math.abs(va.zoom - v.zoom) < 0.002 && Math.abs(va.panX - v.panX) < 0.5 && Math.abs(va.panY - v.panY) < 0.5) {
        v.zoom = va.zoom;
        v.panX = va.panX;
        v.panY = va.panY;
        this.viewAnim = null;
      }
      this.saveDirty = true;
      moving = true;
    }
    if (this.kbFlash && now > this.kbFlash.until) {
      this.kbFlash = null;
      moving = true;
    }
    const kDrag = 1 - Math.exp(-dt / 32);
    const kSlow = 1 - Math.exp(-dt / 130);
    const kScale = 1 - Math.exp(-dt / 110);
    const kStack = 1 - Math.exp(-dt / 90);
    const ex = this.expanded;
    for (const c of this.cards) {
      const k = c.dragging ? kDrag : kSlow;
      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        c.x += dx * k;
        c.y += dy * k;
        moving = true;
      } else if (dx !== 0 || dy !== 0) {
        c.x = c.tx;
        c.y = c.ty;
        moving = true;
      }
      const layer = c.preview ?? c.layer;
      const ts = layer === "bg" ? BG_SCALE : 1;
      // while the keyboard is up only the card being typed in stays visible
      const to = this.typing && c.id !== this.activeId ? 0.05 : this.isHidden(c) ? 0 : this.linkView?.loose.has(c.id) ? 0.5 : layer === "bg" ? BG_OPACITY : 1;
      if (Math.abs(ts - c.s) > 0.002 || Math.abs(to - c.o) > 0.002) {
        c.s += (ts - c.s) * kScale;
        c.o += (to - c.o) * kScale;
        moving = true;
      } else if (c.s !== ts || c.o !== to) {
        c.s = ts;
        c.o = to;
        moving = true;
      }
      const tst = ex && c.groupId === ex.gid ? 0 : c.stack;
      if (Math.abs(tst - c.st) > 0.01) {
        c.st += (tst - c.st) * kStack;
        moving = true;
      } else if (c.st !== tst) {
        c.st = tst;
        moving = true;
      }
    }
    const before = this.toasts.length;
    this.toasts = this.toasts.filter((t) => t.until > now);
    if (before !== this.toasts.length) moving = true;
    if (moving) this.dirty = true;
  }
}
