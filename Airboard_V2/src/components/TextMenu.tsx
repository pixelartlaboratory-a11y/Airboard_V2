import type { Engine } from "../lib/engine";
import { COLORS } from "../lib/theme";

interface Props {
  engine: Engine;
  onChange: () => void;
}

/**
 * Highlight / Copy / Cut / Paste: appears when a text selection is let go. Point a finger at an option and make
 * a fist to choose it (a fist anywhere else closes it). With a mouse, just click.
 */
export default function TextMenu({ engine, onChange }: Props) {
  const g = engine.menuGeom();
  if (!g) return null;
  return (
    <div data-ui className="pointer-events-none fixed inset-0 z-[37]">
      <div
        className="rise pointer-events-auto absolute"
        style={{
          left: g.x,
          top: g.y,
          width: g.w,
          height: g.h,
          borderRadius: 32,
          background: COLORS.umber,
          boxShadow: "0 2px 6px rgba(71,68,64,0.35), 0 22px 44px -16px rgba(71,68,64,0.7)",
        }}
      >
        {g.items.map((it) => {
          const hot = engine.menuHover === it.id;
          return (
            <button
              key={it.id}
              data-ui
              tabIndex={-1}
              onClick={() => {
                engine.menuAct(it.id);
                onChange();
              }}
              className="absolute flex select-none items-center justify-center text-[15px] font-semibold"
              style={{
                left: it.x - g.x,
                top: it.y - g.y,
                width: it.w,
                height: it.h,
                borderRadius: 999,
                background: hot ? COLORS.gold : COLORS.card,
                color: COLORS.ink,
                boxShadow: "0 3px 0 rgba(23,23,25,0.4)",
                transform: hot ? "scale(1.07)" : "none",
                outline: hot ? `3px solid ${COLORS.clay}` : "none",
                outlineOffset: 1,
                transition: "background .08s, transform .08s",
              }}
            >
              {it.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
