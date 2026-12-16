import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import CardView from "./components/CardView";
import DiagPanel from "./components/DiagPanel";
import GroupBar from "./components/GroupBar";
import HandOverlay from "./components/HandOverlay";
import Guide from "./components/Guide";
import LinkBar from "./components/LinkBar";
import TextMenu from "./components/TextMenu";
import SelectionBar from "./components/SelectionBar";
import StartScreen from "./components/StartScreen";
import VirtualKeyboard from "./components/VirtualKeyboard";
import VoiceHud from "./components/VoiceHud";
import { Engine, type Card, type MainHand } from "./lib/engine";
import { initAudio, playSfx } from "./lib/sound";
import { createVoice } from "./lib/voice";
import type { CaretLayout } from "./lib/caret";
import { HandTracker } from "./lib/tracker";

type Phase = "intro" | "loading" | "running" | "mouse";

interface Down {
  x: number;
  y: number;
  t: number;
  /** null = the press started on empty canvas (pan / frame) */
  card: Card | null;
  part: "body" | "edge";
  wasActive: boolean;
  /** Shift / Ctrl / Cmd held = "second hand" behaviour */
  second: boolean;
}

export default function App() {
  const [engine] = useState(() => new Engine(window.innerWidth, window.innerHeight));
  const [, force] = useReducer((n: number) => n + 1, 0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const downRef = useRef<Down | null>(null);

  const [phase, setPhase] = useState<Phase>("intro");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const lastHands = useRef(0);
  const [mainHand, setMainHand] = useState<MainHand>(engine.mainHand);
  const [diag, setDiag] = useState(engine.diag.on);

  /* main loop: camera -> engine -> render ------------------------------ */
  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const tr = trackerRef.current;
      const rep = tr ? tr.poll(now) : null;
      const t0 = performance.now();
      const changed = engine.step(now, rep?.hands ?? null, tr?.aspect ?? 4 / 3);
      const stepMs = performance.now() - t0;
      engine.recordFrame(now, {
        detMs: tr?.detectMs ?? 0,
        ageMs: tr?.ageMs ?? 0,
        stepMs,
        hands: engine.tracks.length,
        cam: tr?.frames ?? 0,
        skipped: tr?.skipped ?? 0,
        rvfc: tr?.rvfc ?? false,
        delegate: tr?.delegate ?? "—",
        live: !!tr,
      });
      if (changed || lastHands.current !== engine.tracks.length) {
        lastHands.current = engine.tracks.length;
        force();
      }
    };
    raf = requestAnimationFrame(loop);
    const save = window.setInterval(() => engine.flush(), 1500);
    const onResize = () => {
      engine.resize(window.innerWidth, window.innerHeight);
      force();
    };
    const onUnload = () => engine.flush();
    const onKey = (e: KeyboardEvent) => {
      const typing = document.activeElement?.tagName === "TEXTAREA";
      if (e.key === "Escape") {
        engine.clearAllSelection();
        engine.closeLinkView();
        setGuide(false);
        force();
      } else if ((e.key === "d" || e.key === "D") && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        engine.diag.on = !engine.diag.on;
        setDiag(engine.diag.on);
        force();
      } else if ((e.key === "Delete" || e.key === "Backspace") && engine.multi.size && !typing) {
        e.preventDefault();
        engine.deleteSelected();
        force();
      } else if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        engine.selectedGroup &&
        !engine.expanded &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        engine.cycle(engine.selectedGroup, e.key === "ArrowRight" ? 1 : -1);
        force();
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(save);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("keydown", onKey);
    };
  }, [engine]);

  useEffect(() => () => trackerRef.current?.stop(), []);

  const onLine = useCallback((id: string, y: number) => engine.setLineY(id, y), [engine]);
  const onLayout = useCallback((l: CaretLayout) => engine.setCaretLayout(l), [engine]);

  /* dark mode: the page behind the board follows */
  useEffect(() => {
    const r = document.documentElement;
    r.style.background = engine.dark ? "#171719" : "#ffffff";
    r.style.colorScheme = engine.dark ? "dark" : "light";
  }, [engine.dark]);

  /* voice capture: the recogniser reports back into the engine */
  useEffect(() => {
    engine.voiceCtl = createVoice({
      state: (s, note) => engine.voiceStatus(s, note),
      interim: (t) => engine.voiceInterimText(t),
      final: (t) => engine.voiceFinal(t),
      hearing: (h) => engine.voiceHeard(h),
    });
    return () => {
      engine.stopVoice();
      engine.voiceCtl = null;
    };
  }, [engine]);

  /* typing sounds: the browser only lets us make sound after a user gesture */
  useEffect(() => {
    engine.sound = playSfx;
    const wake = () => initAudio();
    window.addEventListener("pointerdown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      engine.sound = null;
    };
  }, [engine]);

  /* camera -------------------------------------------------------------- */
  const startCamera = async () => {
    // a real click: only a click may start a download, so this is where the offline voice packs are fetched
    engine.voiceCtl?.preload(["en", "fa"]);
    const video = videoRef.current;
    if (!video) return;
    initAudio();
    setPhase("loading");
    setError(null);
    setStatus("Starting…");
    const tracker = new HandTracker();
    try {
      await tracker.start(video, setStatus);
      trackerRef.current = tracker;
      setPhase("running");
    } catch (e) {
      tracker.stop();
      const err = e as Error & { name?: string };
      let msg = err.message || "Could not start the camera.";
      if (err.name === "NotAllowedError") msg = "Camera permission was denied. Allow camera access in your browser and try again, or continue with the mouse.";
      else if (err.name === "NotFoundError") msg = "No camera was found on this device. You can continue with the mouse.";
      else if (/fetch|network|load|wasm/i.test(msg)) msg = "The hand-tracking model could not be downloaded. Check your connection and try again, or continue with the mouse.";
      setError(msg);
      setPhase("intro");
    }
  };

  /* mouse / touch fallback ---------------------------------------------- */
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    // (a Shift / Ctrl click on a card's text inside the linked-cards view is the "second hand" picking a card)
    const linkPick = !!engine.linkView && (e.shiftKey || e.ctrlKey || e.metaKey);
    if (el.closest("[data-ui]") || (el.closest("textarea") && !linkPick)) return;
    // Shift / Ctrl / Cmd = the "second hand": frame-select on empty canvas, multi-select on a card
    const second = e.shiftKey || e.ctrlKey || e.metaKey;
    const r = engine.pointerDown(e.clientX, e.clientY, performance.now(), second);
    const base = { x: e.clientX, y: e.clientY, t: performance.now(), second };
    downRef.current =
      r && r.type === "card"
        ? { ...base, card: r.card, part: r.part, wasActive: r.wasActive }
        : { ...base, card: null, part: "body", wasActive: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    force();
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!downRef.current) return;
    engine.pointerMove(e.clientX, e.clientY, performance.now());
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = downRef.current;
    downRef.current = null;
    engine.pointerUp();
    if (d) {
      const click = Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && performance.now() - d.t < 600;
      if (click) {
        if (!d.card) engine.clearAllSelection(); // plain click on empty canvas
        else if (d.part === "body") {
          if (d.second) {
            if (engine.linkView) engine.linkTap(d.card);
            else engine.toggleMulti(d.card);
          } 
          else engine.clickCard(d.card, d.wasActive);
        }
      }
    }
    force();
  };
  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest("[data-ui]")) return;
    // Hit-test in the engine: after a press on a card the pointer is captured by the board, so the browser
    // reports the board (not the card) as the target of this event.
    const w = engine.worldOf(e.clientX, e.clientY);
    const hit = engine.hitTest(w.x, w.y, { margin: 4 });
    if (hit) {
      engine.doubleClickCard(hit.card);
      force();
      return;
    }
    engine.addCard(e.clientX, e.clientY);
    force();
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-ui]")) return;
    engine.wheel(e.clientX, e.clientY, e.deltaY);
    force();
  };

  /* render --------------------------------------------------------------- */
  const v = engine.view;
  const order = engine.order();
  const stats = engine.stats();
  const trash = engine.trashRect();
  const trashOn = engine.trashVisible;
  const running = phase === "running";
  const ex = engine.expanded;

  return (
    <div
      className="fixed inset-0 touch-none select-none overflow-hidden"
      style={{
        // dark mode: only the white background turns into the colour of the text; cards keep their colours
        background: engine.dark ? "#171719" : "#ffffff",
        transition: "background .45s ease",
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onWheel={onWheel}
    >
      {/* world */}
      <div
        className="absolute left-0 top-0"
        style={{
          transform: `translate(${v.panX}px, ${v.panY}px) scale(${v.zoom})`,
          transformOrigin: "0 0",
        }}
      >
        {ex && (
          <div
            className="pointer-events-none absolute"
            style={{
              left: ex.frame.x,
              top: ex.frame.y,
              width: ex.frame.w,
              height: ex.frame.h,
              borderRadius: 36,
              border: "2.5px dashed #a99a86",
              background: "rgba(227,209,165,0.14)",
              zIndex: 0,
            }}
          >
            <span className="kbd absolute left-6 top-0 -translate-y-1/2">
              Group · {engine.membersOf(ex.gid).length}
            </span>
          </div>
        )}
        {order.map((c, i) => (
          <CardView
            key={c.id}
            card={c}
            place={engine.place(c)}
            z={i + 1}
            active={engine.activeId === c.id}
            selected={!!c.groupId && !ex && c.stack === 0 && engine.selectedGroup === c.groupId}
            picked={(engine.multi.has(c.id) && (!c.groupId || ex !== null || c.stack === 0)) || engine.linkSource === c.id}
            sel={c.id === engine.activeId ? engine.selRange() : null}
            marked={engine.marqueeHits.has(c.id) && (!c.groupId || ex !== null || c.stack === 0)}
            showEdge={engine.showEdge(c)}
            edgeHot={engine.edgeHot.has(c.id)}
            caret={engine.caretOf(c.id)}
            onLayout={onLayout}
            onLine={onLine}
            onSelect={(id, a, b) => { engine.setNativeSelection(id, a, b); force(); }}
            count={c.stack === 0 && c.groupId && !ex ? engine.membersOf(c.groupId).length : 1}
            onText={(id, t, caret) => { engine.setText(id, t, caret); force(); }}
            onDelete={(id) => { engine.deleteCard(id); force(); }}
          />
        ))}
      </div>

      {/* chrome: top-left */}
      <div className="pointer-events-none fixed left-5 top-5 z-30 flex items-center gap-3">
        <div className="relative h-8 w-8">
          <span className="absolute left-0 top-1 h-6 w-4 rounded-[6px] bg-sand" />
          <span className={`absolute left-[11px] top-0 h-6 w-4 rounded-[6px] ${engine.dark ? "bg-card" : "bg-umber"}`} />
        </div>
        <div>
          <div className={`text-[15px] font-semibold leading-none tracking-tight ${engine.dark ? "text-card" : "text-ink"}`}>Airboard</div>
          <div className={`mt-1 text-[11px] leading-none ${engine.dark ? "text-sand" : "text-clay"}`}>
            Foreground {stats.fg} · Background {stats.bg}
          </div>
        </div>
      </div>

      {/* chrome: top-right */}
      {/* wraps onto a second row on narrow screens instead of running off the edge */}
      <div
        className="fixed right-5 top-5 z-50 flex max-w-[calc(100vw-150px)] flex-wrap items-center justify-end gap-2"
        data-ui
      >
        {running && !engine.kbOpen && (
          <div className="chrome-btn pointer-events-none" style={{ cursor: "default" }}>
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: engine.tracks.length ? "#756052" : "#a99a86" }}
            />
            {engine.tracks.length === 0 ? "No hand" : engine.tracks.length === 1 ? "1 hand" : "2 hands"}
          </div>
        )}
        {phase === "mouse" && !engine.kbOpen && (
          <button className="chrome-btn" onClick={() => setPhase("intro")}>
            Use camera
          </button>
        )}
        <button className="chrome-btn" data-on={diag} onClick={() => { engine.diag.on = !engine.diag.on; setDiag(engine.diag.on); force(); }}>
          Diag
        </button>
        <button className="chrome-btn" data-on={engine.dark} onClick={() => { engine.toggleDark(); force(); }}>
          {engine.dark ? "Light mode" : "Dark mode"}
        </button>
        <button className="chrome-btn" data-on={engine.voiceOn} onClick={() => { engine.toggleVoice(); force(); }}>
          Voice
        </button>
        <button className="chrome-btn" data-on={engine.kbOpen} onClick={() => { engine.toggleKeyboard(); force(); }}>
          Keyboard
        </button>
        {!engine.typing && (
          <>
            <button className="chrome-btn" data-on={!!engine.linkView} onClick={() => { engine.toggleLinkView(); force(); }}>
              Links
            </button>
            <button className="chrome-btn" onClick={() => { engine.arrangeAll(); force(); }}>
              Tidy up
            </button>
          </>
        )}
        {!engine.kbOpen && (
          <button className="chrome-btn" onClick={() => { engine.resetView(); force(); }}>
            {Math.round(v.zoom * 100)}% · Reset view
          </button>
        )}
        <button className="chrome-btn" data-on={guide} onClick={() => setGuide((g) => !g)}>
          Guide
        </button>
      </div>

      <Guide
        open={guide}
        onClose={() => setGuide(false)}
        mainHand={mainHand}
        onMainHand={(h) => { engine.setMainHand(h); setMainHand(h); force(); }}
        onClear={() => { engine.clearAll(); force(); }}
      />

      {/* trash */}
      <div
        className="fixed z-30 flex items-center justify-center gap-2.5"
        style={{
          left: trash.x,
          top: trash.y,
          width: trash.w,
          height: trash.h,
          borderRadius: 40,
          border: `3px dashed ${engine.trashHot ? "#474440" : "#a99a86"}`,
          background: engine.trashHot ? "#474440" : "#ffffff",
          color: engine.trashHot ? "#d8d5cc" : "#474440",
          opacity: trashOn ? 1 : 0,
          transform: `translateY(${trashOn ? 0 : 24}px) scale(${engine.trashHot ? 1.06 : 1})`,
          pointerEvents: "none",
          transition: "opacity .2s ease, transform .2s ease, background .15s ease, color .15s ease",
        }}
      >
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" />
        </svg>
        <span className="text-[20px] font-semibold tracking-tight">Drop to delete</span>
      </div>

      {/* toasts */}
      <div
        className={
          engine.kbOpen
            ? "pointer-events-none fixed right-5 top-20 z-[55] flex flex-col items-end gap-2"
            : "pointer-events-none fixed left-1/2 top-[70px] z-[55] flex -translate-x-1/2 flex-col items-center gap-2 max-[900px]:top-[124px]"
        }
      >
        {engine.toasts.map((t) => (
          <div key={t.id} className="rise rounded-full bg-umber px-4 py-2 text-[12.5px] font-medium text-card shadow-lg">
            {t.text}
          </div>
        ))}
      </div>

      {/* bottom-right legend */}
      <div className={`pointer-events-none fixed bottom-5 right-5 z-30 flex flex-col items-end gap-1.5 text-[11px] ${engine.dark ? "text-sand" : "text-clay"}`}
        style={{ display: engine.kbOpen ? "none" : undefined }}>
        <div className="flex items-center gap-2">
          <span className="inline-block h-3.5 w-2.5 rounded-[3px] bg-card" style={{ boxShadow: "0 0 0 1px #a99a86" }} /> foreground · full size
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-1.5 rounded-[2px] bg-card opacity-80" style={{ boxShadow: "0 0 0 1px #a99a86" }} /> background · ½ size · 80%
        </div>
      </div>

      <GroupBar engine={engine} onChange={force} />
      <DiagPanel engine={engine} />
      <SelectionBar engine={engine} onChange={force} />
      <VirtualKeyboard engine={engine} onChange={force} />
      <VoiceHud engine={engine} onChange={force} />
      <TextMenu engine={engine} onChange={force} />
      <LinkBar engine={engine} onChange={force} />
      {/* the camera feed is only used for tracking and is never displayed */}
      <video
        ref={videoRef}
        className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"
        playsInline
        muted
      />
      <HandOverlay engine={engine} />

      {(phase === "intro" || phase === "loading") && (
        <StartScreen
          loading={phase === "loading"}
          status={status}
          error={error}
          onStart={startCamera}
          onGuide={() => setGuide(true)}
          onSkip={() => {
            engine.voiceCtl?.preload(["en", "fa"]);
            setPhase("mouse");
          }}
        />
      )}
    </div>
  );
}
