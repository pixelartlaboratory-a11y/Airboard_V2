import { useEffect, useState, type ReactNode } from "react";
import type { MainHand } from "../lib/engine";

/* A finger is up, folded down, or "curl": it folds and unfolds in a loop. */
type F = "up" | "down" | "curl";
interface Fingers {
  t: F;
  i: F;
  m: F;
  r: F;
  p: F;
}
const ALL = (v: F): Fingers => ({ t: v, i: v, m: v, r: v, p: v });

const SKIN = "#474440";
const EDGE = "#f3f1ea";
const GOLD = "#d4a940";
const LINE = "#bdb8ac";

const FING = [
  { k: "i", x: 40, len: 44 },
  { k: "m", x: 51, len: 50 },
  { k: "r", x: 62, len: 45 },
  { k: "p", x: 73, len: 34 },
] as const;

/** a flat, minimal hand: palm, four fingers, a thumb. `ok` = thumb and index touching (a pinch) */
function Hand({ f, ok = false, cls = {} }: { f: Fingers; ok?: boolean; cls?: Partial<Record<keyof Fingers, string>> }) {
  return (
    <g fill={SKIN}>
      {FING.map(({ k, x, len }) =>
        f[k] !== "down" && !(ok && k === "i") ? (
          <rect key={k} x={x - 5} y={68 - len} width={10} height={len + 8} rx={5} className={f[k] === "curl" ? "g-curl" : cls[k]} />
        ) : null,
      )}
      {f.t !== "down" && !ok ? (
        <g transform="rotate(-28 33 96)">
          <rect x={24} y={60} width={10} height={44} rx={5} className={f.t === "curl" ? "g-curl" : cls.t} />
        </g>
      ) : null}
      <rect x={34} y={62} width={48} height={44} rx={18} />
      {FING.map(({ k, x }) =>
        f[k] === "down" && !(ok && k === "i") ? (
          <rect key={k} x={x - 5} y={56} width={10} height={22} rx={5} stroke={EDGE} strokeWidth={1.6} />
        ) : null,
      )}
      {f.t === "down" && !ok ? (
        <rect x={38} y={80} width={28} height={10} rx={5} transform="rotate(-6 52 85)" stroke={EDGE} strokeWidth={1.6} />
      ) : null}
      {ok ? (
        <>
          <path d="M45 72 C44 40 19 38 20 62" fill="none" stroke={SKIN} strokeWidth={10} strokeLinecap="round" />
          <path d="M36 98 C24 94 18 82 20 64" fill="none" stroke={SKIN} strokeWidth={10} strokeLinecap="round" />
        </>
      ) : null}
    </g>
  );
}

const One = ({ children }: { children: ReactNode }) => <g transform="translate(29 0)">{children}</g>;
/** the same drawing, mirrored, for the second hand */
const Mirror = ({ children }: { children: ReactNode }) => <g transform="translate(160 0) scale(-1 1)">{children}</g>;

const Lines = ({ x = 84 }: { x?: number }) => (
  <g fill={LINE}>
    <rect x={x} y={34} width={58} height={6} rx={3} />
    <rect x={x} y={50} width={46} height={6} rx={3} />
    <rect x={x} y={66} width={54} height={6} rx={3} />
  </g>
);

const point: Fingers = { ...ALL("down"), i: "up" };

const scenes = {
  point: () => (
    <>
      <One>
        <Hand f={point} />
      </One>
      <circle cx={69} cy={26} r={12} fill="none" stroke={GOLD} strokeWidth={3} strokeLinecap="round" pathLength={100} className="g-ring" transform="rotate(-90 69 26)" />
    </>
  ),
  pinch: () => (
    <g className="g-slide">
      <One>
        <Hand f={ALL("up")} ok />
      </One>
      <circle cx={60} cy={58} r={4} fill={GOLD} className="g-pulse" />
    </g>
  ),
  fist: () => (
    <One>
      <Hand f={ALL("curl")} />
    </One>
  ),
  frame: () => (
    <>
      <g transform="translate(-14 14) scale(.82)">
        <Hand f={ALL("up")} ok />
      </g>
      <rect x={78} y={18} width={64} height={72} rx={6} fill="rgba(212,169,64,.16)" stroke={GOLD} strokeWidth={2.4} strokeDasharray="6 5" className="g-frame" />
    </>
  ),
  three: () => (
    <One>
      <Hand f={{ t: "down", i: "up", m: "up", r: "up", p: "down" }} cls={{ i: "g-bob", m: "g-bob", r: "g-bob" }} />
    </One>
  ),
  palms: () => (
    <>
      <g transform="translate(-4 0)">
        <g className="g-in">
          <Hand f={ALL("up")} />
        </g>
      </g>
      <g transform="translate(164 0) scale(-1 1) translate(-4 0)">
        <g className="g-in">
          <Hand f={ALL("up")} />
        </g>
      </g>
    </>
  ),
  linkPinch: () => (
    <>
      <g transform="translate(-12 6) scale(.9)">
        <g className="g-in">
          <Hand f={ALL("up")} ok />
        </g>
      </g>
      <Mirror>
        <g transform="translate(-12 6) scale(.9)">
          <g className="g-in">
            <Hand f={ALL("up")} ok />
          </g>
        </g>
      </Mirror>
      <rect x={62} y={40} width={16} height={26} rx={4} fill={GOLD} opacity={0.85} />
      <rect x={82} y={40} width={16} height={26} rx={4} fill={GOLD} opacity={0.55} />
    </>
  ),
  twoFists: () => (
    <>
      <g transform="translate(-4 0)">
        <Hand f={ALL("curl")} />
      </g>
      <g transform="translate(164 0) scale(-1 1) translate(-4 0)">
        <Hand f={ALL("curl")} />
      </g>
    </>
  ),
  victory: () => (
    <g className="g-updown">
      <One>
        <Hand f={{ t: "down", i: "up", m: "up", r: "down", p: "down" }} />
      </One>
    </g>
  ),
  rock: () => (
    <>
      <g transform="translate(-14 0)">
        <One>
          <Hand f={{ t: "down", i: "up", m: "down", r: "down", p: "up" }} cls={{ i: "g-bob", p: "g-bob" }} />
        </One>
      </g>
      <g fill={GOLD}>
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x={96 + i * 15} y={64} width={11} height={11} rx={3} className="g-wave" style={{ animationDelay: `${i * 0.25}s` }} />
            <rect x={102 + i * 15} y={80} width={11} height={11} rx={3} className="g-wave" style={{ animationDelay: `${0.12 + i * 0.25}s` }} />
          </g>
        ))}
      </g>
    </>
  ),
  phone: () => (
    <>
      <g className="g-tilt">
        <One>
          <Hand f={{ t: "up", i: "down", m: "down", r: "down", p: "up" }} />
        </One>
      </g>
      <g fill="none" stroke={GOLD} strokeWidth={3} strokeLinecap="round">
        {[0, 1, 2].map((i) => (
          <path key={i} d={`M${46 - i * 9} ${30 - i * 5} q${-7 - i * 2} ${10 + i * 5} 0 ${20 + i * 10}`} className="g-wave" style={{ animationDelay: `${i * 0.3}s` }} />
        ))}
      </g>
    </>
  ),
  cursor: () => (
    <>
      <g transform="translate(-16 0)">
        <One>
          <Hand f={point} />
        </One>
      </g>
      <Lines />
      <rect x={118} y={29} width={2.6} height={16} rx={1.3} fill={SKIN} className="caret-blink" />
    </>
  ),
  select: () => (
    <>
      <g transform="translate(-14 14) scale(.82)">
        <g className="g-slide">
          <Hand f={ALL("up")} ok />
        </g>
      </g>
      <Lines />
      <rect x={84} y={47} width={46} height={12} rx={3} fill="rgba(212,169,64,.55)" className="g-sweep" />
    </>
  ),
  dot: () => (
    <>
      <One>
        <Hand f={{ ...ALL("down"), p: "up" }} />
      </One>
      <circle cx={102} cy={20} r={4.5} fill={GOLD} className="g-pop" />
    </>
  ),
  fists: () => (
    <>
      <g transform="translate(-4 0)">
        <Hand f={ALL("curl")} />
      </g>
      <g transform="translate(164 0) scale(-1 1) translate(-4 0)">
        <g className="g-late">
          <Hand f={ALL("curl")} />
        </g>
      </g>
      <g fontSize={11} fill={SKIN} textAnchor="middle" fontFamily="Inter, sans-serif" fontWeight={600}>
        <text x={50} y={118}>space</text>
        <text x={110} y={118}>⌫</text>
      </g>
    </>
  ),
};
type SceneKey = keyof typeof scenes;

interface Tile {
  scene: SceneKey;
  label: string;
  cap: string;
}

const BOARD: Tile[] = [
  { scene: "point", label: "New card", cap: "hold on empty canvas" },
  { scene: "pinch", label: "Move · Pan", cap: "drag a card or the canvas" },
  { scene: "fist", label: "Select", cap: "main hand · 2nd adds" },
  { scene: "frame", label: "Frame select", cap: "2nd hand, empty canvas" },
  { scene: "linkPinch", label: "Link", cap: "pinch a card with each hand" },
  { scene: "three", label: "Linked cards", cap: "or expand a selected stack" },
  { scene: "palms", label: "Tidy up", cap: "palms together, 2 s" },
  { scene: "twoFists", label: "Dark mode", cap: "both fists" },
  { scene: "victory", label: "Zoom · Text size", cap: "move up and down" },
];

const TYPING: Tile[] = [
  { scene: "rock", label: "Keyboard", cap: "card selected" },
  { scene: "phone", label: "Voice", cap: "thumb + pinky" },
  { scene: "cursor", label: "Move cursor", cap: "point at the text" },
  { scene: "select", label: "Select text", cap: "pinch and drag" },
  { scene: "dot", label: "Dot", cap: "pinky · main hand" },
  { scene: "fists", label: "Space · Delete", cap: "main · second hand" },
  { scene: "twoFists", label: "Language", cap: "both fists · EN ⇄ فارسی" },
];

interface Props {
  open: boolean;
  onClose: () => void;
  mainHand: MainHand;
  onMainHand: (h: MainHand) => void;
  onClear: () => void;
}

/** Gestures as pictures: each one is a small looping drawing, with a few words. */
export default function Guide({ open, onClose, mainHand, onMainHand, onClear }: Props) {
  const [tab, setTab] = useState<"board" | "typing">("board");

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);

  if (!open) return null;
  const tiles = tab === "board" ? BOARD : TYPING;

  return (
    <div data-ui className="fixed inset-0 z-[70] flex items-center justify-center bg-white/85 p-4 backdrop-blur-md" onClick={onClose}>
      <div
        className="rise flex max-h-full w-full max-w-[860px] flex-col overflow-hidden"
        style={{
          borderRadius: 30,
          background: "#d8d5cc",
          boxShadow: "0 2px 4px rgba(71,68,64,0.18), 0 40px 80px -30px rgba(71,68,64,0.55)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-6 pb-3 pt-5">
          <div className="text-[18px] font-semibold tracking-tight text-ink">Guide</div>
          <div className="flex rounded-full bg-white/55 p-0.5" role="tablist">
            {(["board", "typing"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className="rounded-full px-4 py-1.5 text-[12px] font-semibold capitalize transition"
                style={{ background: tab === t ? "#474440" : "transparent", color: tab === t ? "#d8d5cc" : "#474440" }}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            className="flex h-8 w-8 items-center justify-center rounded-full text-[20px] leading-none text-umber hover:bg-white/50"
            onClick={onClose}
            aria-label="Close guide"
          >
            ×
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 overflow-y-auto px-6 pb-4 sm:grid-cols-3 md:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="flex flex-col items-center rounded-2xl bg-white/60 px-2 pb-3 pt-2 text-center">
              <svg viewBox="0 0 160 120" className="h-[92px] w-full" aria-hidden>
                {scenes[t.scene]()}
              </svg>
              <div className="text-[12.5px] font-semibold text-ink">{t.label}</div>
              <div className="mt-0.5 text-[10.5px] leading-tight text-clay">{t.cap}</div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/50 px-6 py-3">
          <div className="flex items-center gap-2 text-[12px] text-umber">
            Main hand
            <div className="flex rounded-full bg-white/55 p-0.5" role="radiogroup" aria-label="Main hand">
              {(["right", "left"] as const).map((h) => (
                <button
                  key={h}
                  role="radio"
                  aria-checked={mainHand === h}
                  onClick={() => onMainHand(h)}
                  className="rounded-full px-3 py-1 text-[11.5px] font-semibold capitalize transition"
                  style={{ background: mainHand === h ? "#474440" : "transparent", color: mainHand === h ? "#d8d5cc" : "#474440" }}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
          <div className="text-[10.5px] text-clay">Mouse: drag · Shift-drag frames · double-click adds a card</div>
          <button className="text-[12px] font-medium text-clay underline-offset-2 hover:underline" onClick={onClear}>
            Reset board
          </button>
        </div>
      </div>
    </div>
  );
}
