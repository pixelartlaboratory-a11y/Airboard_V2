import type { Engine } from "../lib/engine";
import { COLORS } from "../lib/theme";

interface Props {
  engine: Engine;
  onChange: () => void;
}

/** Shown while the linked-cards view is open (and out of the way while a keyboard or voice is typing). */
export default function LinkBar({ engine, onChange }: Props) {
  const lv = engine.linkView;
  if (!lv || engine.typing) return null;
  return (
    <div data-ui className="fixed bottom-6 left-1/2 z-30 -translate-x-1/2">
      <div
        className="rise flex items-center gap-4 px-5 py-3"
        style={{
          borderRadius: 26,
          background: COLORS.umber,
          color: COLORS.card,
          boxShadow: "0 2px 4px rgba(71,68,64,0.25), 0 24px 44px -16px rgba(71,68,64,0.6)",
        }}
      >
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold tracking-tight">Linked cards</div>
          <div className="text-[10.5px] leading-snug opacity-65">
            {lv.source
              ? "Now fist the card to link or unlink it with"
              : "Edit them as usual · 2nd-hand fist on two cards links or unlinks them"}
          </div>
        </div>
        <button
          className="grp-btn grp-wide"
          onClick={() => {
            engine.closeLinkView();
            onChange();
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
