import type { Engine } from "../lib/engine";
import { COLORS } from "../lib/theme";

interface Props {
  engine: Engine;
  onChange: () => void;
}

/** Small panel shown while voice capture is on: state, language, live (not yet final) words. */
export default function VoiceHud({ engine, onChange }: Props) {
  if (!engine.voiceOn) return null;
  const fa = engine.kbLang === "fa";
  const asking = engine.voiceState === "asking";
  const hearing = engine.voiceHearing && !asking;
  // phones: the wrapped toolbar fills the top, so the panel sits at the bottom (above the keyboard if it is open)
  const narrow = typeof window !== "undefined" && window.innerWidth < 620;
  const lift = narrow ? { top: "auto" as const, bottom: window.innerHeight - (engine.kbOpen ? engine.keyboard().y : window.innerHeight) + 12 } : {};

  return (
    <div
      data-ui
      className="rise fixed left-5 top-[84px] z-[36] w-[min(300px,calc(100vw-40px))] rounded-3xl px-4 py-3 text-card"
      style={{
        background: COLORS.umber,
        boxShadow: "0 2px 4px rgba(71,68,64,0.25), 0 24px 44px -16px rgba(71,68,64,0.6)",
        ...lift,
      }}
    >
      <div className="flex items-center gap-3">
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center">
          {!asking && (
            <span
              className="mic-pulse absolute inset-0 rounded-full"
              style={{ background: COLORS.gold, animationDuration: hearing ? "0.7s" : "2s" }}
            />
          )}
          <span
            className="relative flex h-9 w-9 items-center justify-center rounded-full"
            style={{ background: hearing ? COLORS.gold : COLORS.card, color: COLORS.ink }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold" style={{ fontFamily: fa ? '"Vazirmatn", "Inter", sans-serif' : undefined }}>
            {asking ? "Allow the microphone…" : fa ? "Listening · فارسی" : "Listening · English"}
          </div>
          <div className="truncate text-[10.5px] opacity-60">{engine.voiceNote || "voice capture"}</div>
        </div>
        <button
          data-ui
          className="grp-btn grp-wide"
          aria-label="Switch language"
          onClick={() => {
            engine.toggleLang();
            onChange();
          }}
        >
          {fa ? "فا" : "EN"}
        </button>
        <button
          data-ui
          className="grp-btn"
          aria-label="Stop voice capture"
          onClick={() => {
            engine.stopVoice();
            onChange();
          }}
        >
          ×
        </button>
      </div>
      {engine.voiceInterim && (
        <div
          dir="auto"
          className="mt-2 rounded-xl px-3 py-2 text-[13px] leading-snug"
          style={{ background: "rgba(216,213,204,0.12)", fontFamily: fa ? '"Vazirmatn", "Inter", sans-serif' : undefined }}
        >
          {engine.voiceInterim}
        </div>
      )}
      <div className="mt-2 text-[10.5px] leading-snug opacity-55">
        point = move the cursor · main fist = space · 2nd fist = backspace · both fists = EN ⇄ فارسی · phone sign = stop
      </div>
    </div>
  );
}
