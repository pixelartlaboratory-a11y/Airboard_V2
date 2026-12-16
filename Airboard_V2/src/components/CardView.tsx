import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Card, Placement } from "../lib/engine";
import {
  caretXY,
  cpToUnit,
  isRtlText,
  measureText,
  rangeRects,
  unitToCp,
  type Box,
  type CaretLayout,
} from "../lib/caret";
import { COLORS, MARK_DARK, MARK_LIGHT, isDark, textColorFor } from "../lib/theme";

/** where the text starts on the card: 20px side padding; 36px header + 4px top padding */
const TEXT_X = 20;
const TEXT_Y = 40;
const TEXT_BOTTOM = 24;

interface Boxes {
  marks: Box[];
  sel: Box[];
}
const NO_BOXES: Boxes = { marks: [], sel: [] };

interface Props {
  card: Card;
  place: Placement;
  z: number;
  active: boolean;
  /** the card's stack is selected */
  selected: boolean;
  /** part of the multi-selection (or the card a link is being made from) */
  picked: boolean;
  /** inside the selection frame that is being drawn right now */
  marked: boolean;
  /** the bottom line (height handle) is shown – hidden inside collapsed stacks */
  showEdge: boolean;
  /** a hand is hovering over / dragging the bottom line */
  edgeHot: boolean;
  /** number of cards in this card's stack (shown on the front card) */
  count: number;
  /** text cursor (character index) while this card is being typed in, otherwise -1 */
  caret: number;
  /** the selected characters [from, to) while this card is being typed in */
  sel: [number, number] | null;
  /** reports where every character sits, so a fingertip can be mapped to a text position */
  onLayout: (l: CaretLayout) => void;
  /** reports where the active line is (card pixels) so the card can be fed up like typewriter paper */
  onLine: (id: string, y: number) => void;
  onText: (id: string, text: string, caret: number) => void;
  /** the text box itself changed its selection (mouse / physical keyboard) */
  onSelect: (id: string, start: number, end: number) => void;
  onDelete: (id: string) => void;
}

export default function CardView({
  card,
  place,
  z,
  active,
  selected,
  picked,
  marked,
  showEdge,
  edgeHot,
  count,
  caret,
  sel,
  onLayout,
  onLine,
  onText,
  onSelect,
  onDelete,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLDivElement>(null);
  const prevText = useRef<string | null>(null);
  /** the text box only reports a selection that came from a real mouse / keyboard action just now */
  const userUntil = useRef(0);
  const [boxes, setBoxes] = useState<Boxes>(NO_BOXES);
  const boxKey = useRef("");
  /** bumps whenever a web font finishes loading: letters change width, so the text has to be measured again */
  const [fontTick, setFontTick] = useState(0);

  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let live = true;
    const bump = () => {
      if (live) setFontTick((t) => t + 1);
    };
    void fonts.ready.then(bump);
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      live = false;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (active) {
      el.focus({ preventScroll: true });
      const n = el.value.length;
      el.setSelectionRange(n, n);
    } else if (document.activeElement === el) {
      el.blur();
    }
  }, [active]);

  // Persian / Arabic text is set in Vazirmatn and flows right to left
  const fa = /[\u0600-\u06FF]/.test(card.text);
  const rtl = isRtlText(card.text);
  const dark = isDark(card.color);
  const ink = textColorFor(card.color);
  const accent = dark ? COLORS.gold : COLORS.clay;
  // content fades out as the card slides underneath the stack
  const vis = Math.min(1, Math.max(0, 1 - card.st * 2));
  const lifted = card.dragging;
  const highlighted = picked || marked;
  const fontFamily = fa ? '"Vazirmatn", "Inter", ui-sans-serif, sans-serif' : "inherit";
  const selA = sel ? sel[0] : -1;
  const selB = sel ? sel[1] : -1;
  const hasMarks = card.marks.length > 0;

  // Lay the text out on an invisible twin of the text box, then (1) keep the cursor line in view, (2) tell the
  // engine where every character is, (3) draw the cursor, (4) keep the real textarea's selection in step,
  // (5) paint highlights and the selection.
  useLayoutEffect(() => {
    const m = mirrorRef.current;
    const ta = ref.current;
    const cEl = caretRef.current;
    if (!m || !ta) {
      if (cEl) cEl.style.display = "none";
      prevText.current = null;
      if (boxKey.current !== "") {
        boxKey.current = "";
        setBoxes(NO_BOXES);
      }
      return;
    }
    const meas = measureText(m, card.text, TEXT_X, TEXT_Y, rtl);
    let st = ta.scrollTop;
    if (active) {
      const idx = Math.min(Math.max(caret, 0), meas.x.length - 1);
      const visible = card.h - TEXT_Y - TEXT_BOTTOM;
      const top = meas.y[idx] - TEXT_Y;
      const bottom = top + meas.h[idx];
      if (bottom > st + visible) st = bottom - visible;
      if (top < st) st = top;
      if (Math.abs(st - ta.scrollTop) > 0.5) ta.scrollTop = Math.max(0, st);
      st = ta.scrollTop;
      const layout: CaretLayout = { id: card.id, rtl, x: meas.x, y: meas.y.map((v) => v - st), w: meas.w, h: meas.h, brk: meas.brk };
      onLayout(layout);

      const xy = caretXY(layout, idx);
      if (cEl && xy) {
        cEl.style.display = "block";
        cEl.style.left = `${xy.x - 1.25}px`;
        cEl.style.top = `${xy.y}px`;
        cEl.style.height = `${xy.h}px`;
      }
      const u0 = cpToUnit(card.text, selA >= 0 ? selA : idx);
      const u1 = cpToUnit(card.text, selB >= 0 ? selB : idx);
      if (ta.selectionStart !== u0 || ta.selectionEnd !== u1) {
        ta.setSelectionRange(u0, u1);
        if (Math.abs(ta.scrollTop - st) > 0.5) ta.scrollTop = st; // moving the selection must not move the text
      }
      // typewriter feed: only when the text changed, never while the cursor is merely being moved around
      if (prevText.current !== card.text) {
        prevText.current = card.text;
        if (xy) onLine(card.id, xy.y + xy.h / 2);
      }
    } else {
      if (cEl) cEl.style.display = "none";
      prevText.current = null;
    }
    // highlighter marks (always) and the selection (while typing)
    const lay = { x: meas.x, y: meas.y.map((v) => v - st), w: meas.w, h: meas.h };
    const next: Boxes = {
      marks: card.marks.flatMap(([a, b]) => rangeRects(lay, a, b)),
      sel: active && selA >= 0 ? rangeRects(lay, selA, selB) : [],
    };
    const key = JSON.stringify(next, (_k, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v));
    if (key !== boxKey.current) {
      boxKey.current = key;
      setBoxes(next);
    }
  }, [active, card.text, card.fontSize, card.w, card.h, card.id, card.marks, caret, selA, selB, rtl, fa, fontTick, onLayout, onLine]);

  const touchInput = () => {
    userUntil.current = performance.now() + 400;
  };

  return (
    <div
      data-card={card.id}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: card.w,
        height: card.h,
        zIndex: z,
        opacity: card.o,
        visibility: card.o < 0.01 ? "hidden" : "visible",
        transformOrigin: "50% 50%",
        transform: `translate3d(${place.cx - card.w / 2}px, ${place.cy - card.h / 2}px, 0) rotate(${place.rot}rad) scale(${place.s})`,
        willChange: "transform, opacity",
      }}
    >
      <div
        className="relative flex h-full w-full flex-col overflow-hidden"
        style={{
          background: card.color,
          color: ink,
          borderRadius: 20,
          boxShadow: lifted
            ? "0 2px 4px rgba(71,68,64,0.2), 0 26px 44px -14px rgba(71,68,64,0.5)"
            : "0 1px 2px rgba(71,68,64,0.2), 0 12px 26px -14px rgba(71,68,64,0.42)",
          outline: active
            ? `2.5px solid ${accent}`
            : selected
              ? `2.5px dashed ${accent}`
              : picked
                ? `3px solid ${COLORS.umber}`
                : marked
                  ? `3px dashed ${COLORS.umber}`
                  : "none",
          outlineOffset: 3,
          transition: "outline-color .2s",
        }}
      >
        <div className="flex h-9 shrink-0 items-center justify-between px-4 pt-1" style={{ opacity: vis }}>
          <div className="grid grid-cols-3 gap-[3px] opacity-45">
            {Array.from({ length: 6 }).map((_, i) => (
              <span key={i} className="block h-[3px] w-[3px] rounded-full" style={{ background: ink }} />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {active && (
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] opacity-70">
                Typing · {card.fontSize}px
              </span>
            )}
            {count > 1 && (
              <span
                className="rounded-full px-1.5 text-[10px] font-bold leading-[16px]"
                style={{ background: ink, color: card.color }}
              >
                {count}
              </span>
            )}
            <button
              data-ui
              aria-label="Delete card"
              onClick={() => onDelete(card.id)}
              className="flex h-5 w-5 items-center justify-center rounded-full text-[14px] leading-none opacity-40 transition hover:opacity-100"
              style={{ color: ink }}
            >
              ×
            </button>
          </div>
        </div>

        {/* highlighter marks and the text selection, painted behind the text */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
          style={{ top: 36, opacity: vis }}
        >
          {boxes.marks.map((b, i) => (
            <div
              key={`m${i}`}
              style={{
                position: "absolute",
                left: b.x - 2,
                top: b.y - 36 - 1,
                width: b.w + 4,
                height: b.h + 2,
                borderRadius: 4,
                background: dark ? MARK_DARK : MARK_LIGHT,
              }}
            />
          ))}
          {boxes.sel.map((b, i) => (
            <div
              key={`s${i}`}
              style={{
                position: "absolute",
                left: b.x - 1,
                top: b.y - 36 - 1,
                width: b.w + 2,
                height: b.h + 2,
                borderRadius: 3,
                background: dark ? "rgba(227,209,165,0.42)" : "rgba(71,68,64,0.3)",
              }}
            />
          ))}
        </div>

        <textarea
          ref={ref}
          value={card.text}
          readOnly={!active}
          tabIndex={-1}
          spellCheck={false}
          dir="auto"
          placeholder="Type an idea…"
          onChange={(e) => onText(card.id, e.target.value, unitToCp(e.target.value, e.target.selectionStart))}
          onKeyDown={touchInput}
          onKeyUp={touchInput}
          onMouseDown={touchInput}
          onMouseUp={touchInput}
          onTouchStart={touchInput}
          onTouchEnd={touchInput}
          onMouseMove={(e) => {
            if (e.buttons) touchInput();
          }}
          onSelect={(e) => {
            // the engine drives the selection (hands, dictation): only a real mouse / key action reports back
            if (!active || performance.now() > userUntil.current) return;
            const el = e.currentTarget;
            onSelect(card.id, unitToCp(card.text, el.selectionStart), unitToCp(card.text, el.selectionEnd));
          }}
          className="card-text block w-full flex-1 resize-none bg-transparent px-5 pb-6 pt-1 outline-none"
          style={{
            fontSize: card.fontSize,
            lineHeight: fa ? 1.6 : 1.35,
            color: ink,
            // the cursor is drawn by the card itself (it can be moved by a fingertip), so the native one hides
            caretColor: active ? "transparent" : ink,
            pointerEvents: active ? "auto" : "none",
            opacity: vis,
            fontFamily,
          }}
        />

        {/* the text cursor */}
        <div
          ref={caretRef}
          aria-hidden
          className="caret-blink pointer-events-none absolute"
          style={{ display: "none", width: 2.5, borderRadius: 2, background: ink, opacity: vis }}
        />

        {/* the bottom line of the card is the height handle */}
        {showEdge && (
          <div
            data-edge
            className="absolute inset-x-0 bottom-0 flex items-end justify-center"
            style={{ height: 26, paddingBottom: 9, cursor: "ns-resize", opacity: vis }}
          >
            <div
              style={{
                height: edgeHot ? 5 : 3,
                width: "calc(100% - 36px)",
                borderRadius: 999,
                background: edgeHot ? accent : ink,
                opacity: edgeHot ? 0.95 : 0.22,
                transition: "height .15s ease, opacity .15s ease, background .15s ease",
              }}
            />
          </div>
        )}
      </div>

      {/* invisible twin of the text box: only here to measure where every character is */}
      {(active || hasMarks) && (
        <div
          ref={mirrorRef}
          aria-hidden
          dir="auto"
          style={{
            position: "absolute",
            left: TEXT_X,
            top: TEXT_Y,
            width: card.w - TEXT_X * 2,
            visibility: "hidden",
            pointerEvents: "none",
            whiteSpace: "pre-wrap",
            overflowWrap: "break-word",
            fontSize: card.fontSize,
            lineHeight: fa ? 1.6 : 1.35,
            fontFamily,
          }}
        >
          {card.text + "\u200b"}
        </div>
      )}

      {/* multi-selection tick */}
      {highlighted && (
        <div
          className="absolute flex items-center justify-center rounded-full"
          style={{
            left: -9,
            top: -9,
            width: 24,
            height: 24,
            background: COLORS.umber,
            color: COLORS.card,
            boxShadow: "0 0 0 3px #ffffff",
            opacity: marked && !picked ? 0.7 : 1,
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
      )}
    </div>
  );
}
