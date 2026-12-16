import type { Engine } from "../lib/engine";
import { COLORS } from "../lib/theme";

interface Props {
  engine: Engine;
  onChange: () => void;
}

/**
 * The floating on-screen keyboard: a normal keyboard with big round keys.
 * Hands type by pinching a key (either hand); the mouse just clicks the keys.
 */
export default function VirtualKeyboard({ engine, onChange }: Props) {
  if (!engine.kbOpen) return null;
  const g = engine.keyboard();
  const fa = engine.kbLang === "fa";
  const flash = engine.kbFlash?.id;
  const fontSize = Math.max(16, Math.min(40, g.d * 0.44));

  return (
    <div data-ui className="pointer-events-none fixed inset-0 z-[35]">
      {/* hand-control cheat sheet — only where there is room beside the keyboard */}
      <div
        className="rise absolute flex flex-col gap-1.5 rounded-2xl bg-umber/90 px-4 py-3 text-[11.5px] font-medium leading-tight text-card shadow-lg"
        style={{
          left: g.x + g.w + 16,
          top: Math.max(64, g.y - 206),
          width: 214,
          display: g.x + g.w + 246 > window.innerWidth ? "none" : undefined,
        }}
      >
        <div className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-60">Hand controls</div>
        <div><b>Pinch</b> · click a key</div>
        <div><b>Main fist</b> · space</div>
        <div><b>2nd fist</b> · backspace</div>
        <div><b>Both fists</b> · {fa ? "English" : "فارسی"}</div>
        <div><b>Main pinky</b> · dot</div>
        <div><b>2nd pinky</b> · enter</div>
        <div><b>Rock sign</b> · close</div>
      </div>

      <div
        className="rise pointer-events-auto absolute"
        style={{
          left: g.x,
          top: g.y,
          width: g.w,
          height: g.h,
          borderRadius: 34,
          background: COLORS.umber,
          boxShadow: "0 2px 6px rgba(71,68,64,0.35), 0 30px 70px -20px rgba(71,68,64,0.75)",
        }}
      />
      {g.keys.map((k) => {
        const hot = engine.kbHover.has(k.id);
        const pressed = flash === k.id;
        const special = k.kind !== "char" && k.kind !== "space";
        const on = k.kind === "shift" && engine.kbShift;
        const base = pressed ? COLORS.umber : hot || on ? COLORS.gold : special ? COLORS.sand : COLORS.card;
        const fg = pressed ? COLORS.card : COLORS.ink;
        return (
          <button
            key={k.id}
            data-ui
            tabIndex={-1}
            onClick={() => {
              engine.pressKey(k.id);
              onChange();
            }}
            className="pointer-events-auto absolute flex select-none items-center justify-center"
            style={{
              left: k.x,
              top: k.y,
              width: k.w,
              height: k.h,
              borderRadius: k.h / 2,
              // the key fills up from the bottom while an index finger holds on it
              background: base,
              color: fg,
              fontSize: k.kind === "space" ? fontSize * 0.62 : k.kind === "char" ? fontSize : fontSize * 0.74,
              fontWeight: 600,
              fontFamily: fa ? '"Vazirmatn", "Inter", sans-serif' : "inherit",
              letterSpacing: k.kind === "space" ? "0.08em" : undefined,
              boxShadow: pressed ? "inset 0 2px 6px rgba(0,0,0,0.35)" : "0 3px 0 rgba(23,23,25,0.4)",
              transform: pressed ? "translateY(3px) scale(0.96)" : hot ? "scale(1.06)" : "none",
              outline: hot ? `3px solid ${COLORS.clay}` : "none",
              outlineOffset: 2,
              transition: "background .08s, transform .08s, box-shadow .08s",
              zIndex: hot ? 2 : 1,
            }}
          >
            {k.label}
          </button>
        );
      })}
    </div>
  );
}
