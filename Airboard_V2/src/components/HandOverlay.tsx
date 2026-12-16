import { useEffect, useRef } from "react";
import type { Engine } from "../lib/engine";
import { COLORS } from "../lib/theme";

const TAU = Math.PI * 2;

export default function HandOverlay({ engine }: { engine: Engine }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let raf = 0;

    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      cv.width = window.innerWidth * dpr;
      cv.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      // Every frame starts from an empty canvas: without this the cursors paint over the previous
      // frame and leave a frozen trail of circles behind every hand movement.
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      const mainC = COLORS.umber;
      const secondC = COLORS.clay;
      const ringC = COLORS.clay;

      // selection frame (second hand pinching empty canvas, or Shift-drag with the mouse)
      const mq = engine.marquee;
      if (mq) {
        const x = Math.min(mq.x0, mq.x1);
        const y = Math.min(mq.y0, mq.y1);
        const w = Math.abs(mq.x1 - mq.x0);
        const h = Math.abs(mq.y1 - mq.y0);
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 10);
        ctx.fillStyle = "rgba(227,209,165,0.22)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = ringC;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (const t of engine.tracks) {
        const { x, y } = t.cur;
        const pinching = t.pinching;
        const fisting = t.stable === "fist" && !pinching;
        const pointing = t.stable === "point" && !pinching;
        const main = t.role === "main";

        // soft halo
        ctx.beginPath();
        ctx.arc(x, y, pinching || fisting ? 30 : 26, 0, TAU);
        ctx.fillStyle = "rgba(227,209,165,0.28)";
        ctx.fill();

        // cursor
        if (fisting) {
          // a fist is a "click": filled ring with a square core so it reads differently from a pinch
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, TAU);
          ctx.fillStyle = main ? mainC : secondC;
          ctx.fill();
          ctx.lineWidth = 4;
          ctx.strokeStyle = COLORS.gold;
          ctx.stroke();
          ctx.fillStyle = COLORS.gold;
          ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, pinching ? (t.grab || engine.kbOpen ? 11 : 9) : pointing ? 13 : 10, 0, TAU);
          if (pinching) {
            ctx.fillStyle = main ? mainC : secondC;
            ctx.fill();
            ctx.lineWidth = 4;
            ctx.strokeStyle = COLORS.gold;
            ctx.stroke();
          } else {
            ctx.fillStyle = pointing ? "rgba(227,209,165,0.7)" : "rgba(255,255,255,0.55)";
            ctx.fill();
            ctx.lineWidth = 2.5;
            // the second hand gets a dashed ring so the two cursors are easy to tell apart
            if (!main) ctx.setLineDash([4, 3]);
            ctx.strokeStyle = pointing ? mainC : main ? secondC : COLORS.sand;
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
        if (pointing) {
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, TAU);
          ctx.fillStyle = mainC;
          ctx.fill();
        }

        // dwell / hold progress
        if (t.progress > 0) {
          ctx.beginPath();
          ctx.arc(x, y, 24, -Math.PI / 2, -Math.PI / 2 + TAU * t.progress);
          ctx.lineWidth = 4;
          ctx.lineCap = "round";
          ctx.strokeStyle = ringC;
          ctx.stroke();
          ctx.lineCap = "butt";
        }

        // role + gesture chip
        const label = `${main ? "Main" : "2nd"}${t.hint ? " · " + t.hint : ""}`;
        ctx.font = "600 11px Inter, Vazirmatn, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        const w = tw + 20;
        const h = 22;
        const bx = Math.min(window.innerWidth - w - 8, x + 22);
        const by = Math.max(8, y - 38);
        ctx.beginPath();
        ctx.roundRect(bx, by, w, h, 11);
        ctx.fillStyle = t.hint ? COLORS.umber : "rgba(71,68,64,0.55)";
        ctx.fill();
        ctx.fillStyle = COLORS.card;
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx + 10, by + h / 2 + 0.5);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, [engine]);

  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-40 h-full w-full" />;
}
