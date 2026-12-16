import type { Engine } from "../lib/engine";

interface Props {
  engine: Engine;
}

const n = (v: number, d = 1) => v.toFixed(d);

/**
 * Small FPS / latency read-out, bottom-left. Purely informational: it never takes pointer events.
 * Toggle it with the "Diag" button or the D key.
 */
export default function DiagPanel({ engine }: Props) {
  const d = engine.diag;
  if (!d.on) return null;
  const ours = d.ageMs + d.detMs + d.stepMs + d.smoothMs;

  const row = (label: string, value: string, hint?: string) => (
    <div className="flex items-baseline justify-between gap-3" title={hint}>
      <span className="opacity-55">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <div
      data-diag
      className="pointer-events-none fixed bottom-5 left-5 z-30 w-[248px] rounded-2xl px-4 py-3 text-[11px] leading-[1.55] text-card"
      style={{
        background: "#474440",
        boxShadow: "0 2px 4px rgba(71,68,64,0.25), 0 18px 34px -16px rgba(71,68,64,0.6)",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <div className="text-[9.5px] font-bold uppercase tracking-[0.16em] opacity-60">Diagnostics</div>
      <div className="mb-1.5 text-[9.5px] uppercase tracking-[0.1em] opacity-45">
        {d.live ? `${d.delegate} · ${d.rvfc ? "frame callback" : "polling"}` : "no camera"}
      </div>
      {row("camera", `${n(d.camFps)} fps`, "camera frames actually read per second")}
      {row("screen", `${n(d.appFps)} fps`, "animation frames per second")}
      {row("detect", `${n(d.detMs)} ms`, "time inside the hand model (average)")}
      {row("detect last", `${n(d.detLast)} ms`, "time spent in the hand model on the most recent frame")}
      {row("detect max", `${n(d.detMax)} ms`, "worst recent detection time")}
      {row("engine", `${n(d.stepMs)} ms`, "engine time for this frame")}
      {row("frame age", `${n(d.ageMs)} ms`, "how long after a camera frame reached the screen we read it")}
      {row("cursor", `${n(d.smoothMs, 0)} ms`, "current cursor filter time constant")}
      {row("hands", `${d.hands}`, "hands currently tracked")}
      {row("skipped", `${d.skipped}`, "camera frames we could not use")}
      {d.detMs > 33 && (
        <div className="mt-2 border-t border-card/25 pt-2 opacity-70">
          The hand model runs on the main thread, so the screen can only refresh about {Math.round(1000 / Math.max(d.detMs, 1))}
          × per second while it works. It is the bottleneck right now.
        </div>
      )}
      <div className="mt-2 border-t border-card/25 pt-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="opacity-55">our latency</span>
          <span>{n(ours, 0)} ms</span>
        </div>
        <div className="mt-1 opacity-45">
          frame age + detect + engine + cursor filter. The camera pipeline itself (capture → USB → decode) adds
          roughly 30–60 ms and cannot be measured from inside the page.
        </div>
      </div>
    </div>
  );
}
