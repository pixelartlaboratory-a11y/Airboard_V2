import type { Engine } from "../lib/engine";

interface Props {
  engine: Engine;
  onChange: () => void;
}

export default function GroupBar({ engine, onChange }: Props) {
  const gid = engine.selectedGroup;
  const count = gid ? engine.membersOf(gid).length : 0;
  const open = !!gid && !engine.trashVisible && engine.multi.size === 0 && !engine.typing;
  const expanded = !!engine.expanded;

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
          <span className="px-3 text-[12px] font-semibold tracking-tight">Group · {count} cards</span>
          {!expanded && (
            <>
              <button
                className="grp-btn"
                aria-label="Previous card"
                onClick={act(() => gid && engine.cycle(gid, -1))}
              >
                ‹
              </button>
              <button className="grp-btn" aria-label="Next card" onClick={act(() => gid && engine.cycle(gid, 1))}>
                ›
              </button>
            </>
          )}
          <button className="grp-btn grp-wide" onClick={act(() => engine.toggleExpand())}>
            {expanded ? "Collapse" : "Expand"}
          </button>
          <button className="grp-btn" aria-label="Deselect group" onClick={act(() => engine.clearSelection())}>
            ×
          </button>
        </div>
        <div className="px-3 text-[10.5px] leading-none text-sand">
          {expanded
            ? "Drop a card outside the dashed frame to take it out · index + middle + ring fingers to collapse"
            : "Fist the stack again for the next card · fist on empty canvas to deselect · index + middle + ring fingers to expand"}
        </div>
      </div>
    </div>
  );
}
