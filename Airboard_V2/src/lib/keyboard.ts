// Layout + geometry of the floating on-screen keyboard (screen coordinates).
// A normal keyboard: big round letter keys in standard rows, centred near the bottom of the screen.
// The engine uses it to hit-test hand cursors, React uses it to draw the very same keys.

export type Lang = "en" | "fa";
export type KeyKind = "char" | "back" | "shift" | "lang" | "space" | "enter";

export interface KeyDef {
  id: string;
  kind: KeyKind;
  /** what is drawn on the key */
  label: string;
  /** what is typed (char keys) */
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KeyboardGeom {
  x: number;
  y: number;
  w: number;
  h: number;
  /** diameter of a round key */
  d: number;
  keys: KeyDef[];
}

type Special = { k: Exclude<KeyKind, "char">; w: number };
type Tok = string | Special;

const BACK: Special = { k: "back", w: 2 };
const BOTTOM: Tok[] = [
  { k: "lang", w: 2 },
  { k: "space", w: 8.6 },
  { k: "enter", w: 2.4 },
];

const EN: Tok[][] = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", BACK],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "@", "#"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'"],
  [{ k: "shift", w: 1.8 }, "z", "x", "c", "v", "b", "n", "m", ",", ".", "!", "?"],
  BOTTOM,
];

// Persian standard layout
const FA: Tok[][] = [
  ["۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹", "۰", "-", BACK],
  ["ض", "ص", "ث", "ق", "ف", "غ", "ع", "ه", "خ", "ح", "ج", "چ"],
  ["ش", "س", "ی", "ب", "ل", "ا", "ت", "ن", "م", "ک", "گ"],
  ["ئ", "ظ", "ط", "ز", "ر", "ذ", "د", "پ", "و", "ژ", "،", "؟"],
  BOTTOM,
];

const SPECIAL_LABEL: Record<Lang, Record<Exclude<KeyKind, "char">, string>> = {
  en: { back: "⌫", shift: "⇧", lang: "EN", space: "space", enter: "⏎" },
  fa: { back: "⌫", shift: "⇧", lang: "فا", space: "فاصله", enter: "⏎" },
};

/** Width of the widest row, in key units. */
const UNITS = 13;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function buildKeyboard(W: number, H: number, lang: Lang, shift: boolean): KeyboardGeom {
  const rows = lang === "fa" ? FA : EN;
  // On a phone the width is the binding constraint: 13 key units have to fit in ~390px, so the padding and
  // gaps tighten up and the keys shrink — but they always stay inside the screen instead of running off it.
  const narrow = W < 620;
  const pad = narrow ? 10 : 22;
  const gap = narrow ? 5 : 10;
  // as big as the screen allows: up to 96% of the width and 60% of the height (so it reaches above the centre)
  const dW = (Math.min(W * 0.96, 1700) - pad * 2 - gap * (UNITS - 1)) / UNITS;
  const dH = (H * 0.6 - pad * 2 - gap * (rows.length - 1)) / rows.length;
  const d = clamp(Math.min(dW, dH), 18, 112);
  const w = UNITS * d + gap * (UNITS - 1) + pad * 2;
  const h = rows.length * d + gap * (rows.length - 1) + pad * 2;
  const x = (W - w) / 2;
  // floating, with some air below it
  const y = H - Math.max(28, H * 0.045) - h;
  const keys: KeyDef[] = [];
  rows.forEach((row, r) => {
    const widths = row.map((t) => {
      const wt = typeof t === "string" ? 1 : t.w;
      return wt * d + (wt - 1) * gap;
    });
    const total = widths.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
    let cx = x + (w - total) / 2;
    const cy = y + pad + r * (d + gap);
    row.forEach((t, i) => {
      const id = `${r}-${i}`;
      if (typeof t === "string") {
        const v = lang === "en" && shift ? t.toUpperCase() : t;
        keys.push({ id, kind: "char", label: v, value: v, x: cx, y: cy, w: widths[i], h: d });
      } else {
        keys.push({ id, kind: t.k, label: SPECIAL_LABEL[lang][t.k], value: "", x: cx, y: cy, w: widths[i], h: d });
      }
      cx += widths[i] + gap;
    });
  });
  return { x, y, w, h, d, keys };
}

/**
 * The key under a screen point. Round keys leave gaps between them, and a pinch landing in a gap used to
 * hit nothing at all — so anywhere inside the keyboard a press resolves to the nearest key instead.
 */
export function keyAt(g: KeyboardGeom, sx: number, sy: number): KeyDef | null {
  if (sx < g.x - 6 || sx > g.x + g.w + 6 || sy < g.y - 6 || sy > g.y + g.h + 6) return null;
  let nearest: KeyDef | null = null;
  let nearestD = Infinity;
  for (const k of g.keys) {
    const r = k.h / 2;
    const cx = Math.min(Math.max(sx, k.x + r), k.x + k.w - r);
    if (Math.hypot(sx - cx, sy - (k.y + r)) <= r + 5) return k; // direct hit, with a little margin
    const d = Math.hypot(sx - (k.x + k.w / 2), sy - (k.y + k.h / 2));
    if (d < nearestD) {
      nearestD = d;
      nearest = k;
    }
  }
  return nearest;
}
