import type { Engine } from "../lib/engine";

interface Props {
  engine: Engine;
  onChange: () => void;
}

/** Floating bar shown while several cards are selected (frame / second-hand fist). */
export default function SelectionBar({ engine, onChange }: Props) {
  const count = engine.multi.size;
  const open = count > 0 && !engine.trashVisible && !engine.marquee && !engine.typing;

  const act = (fn: () => void) => () => {
    fn();
    onChange();
  };

  return (
    <div
      data-ui
      className="fixed bottom-6 left-1/2 z-30"
      style={{
        opacity: open ? 1 : 0,
        transform: `translate(-50%, ${open ? 0 : 16}px)`,
        pointerEvents: open ? "auto" : "none",
        transition: "opacity .2s ease, transform .2s ease",
      }}
    >
      <div
        className="flex flex-col items-center gap-2 px-3 pb-3 pt-2.5"
        style={{
          borderRadius: 26,
          background: "#474440",
          color: "#d8d5cc",
          boxShadow: "0 2px 4px rgba(71,68,64,0.25), 0 24px 44px -16px rgba(71,68,64,0.6)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <span className="px-3 text-[12px] font-semibold tracking-tight">
            {count} {count === 1 ? "card" : "cards"} selected
          </span>
          <button className="grp-btn grp-wide" onClick={act(() => engine.stackSelected())}>
            Stack
          </button>
          <button className="grp-btn grp-wide" onClick={act(() => engine.deleteSelected())}>
            Delete
          </button>
          <button className="grp-btn" aria-label="Deselect" onClick={act(() => engine.clearAllSelection())}>
            ×
          </button>
        </div>
        <div className="px-3 text-[10.5px] leading-none text-sand">
          Pinch one selected card to move them all · drop on the bin to delete · main-hand fist on empty canvas to deselect
        </div>
      </div>
    </div>
  );
}
