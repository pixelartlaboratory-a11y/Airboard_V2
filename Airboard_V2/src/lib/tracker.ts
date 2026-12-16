import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { RawHand } from "./hand";

const WASM_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/** One camera frame, read at the moment it reached the screen. */
export interface FrameReport {
  hands: RawHand[] | null;
  /** ms between the frame being shown and us starting to read it (how stale our input is) */
  ageMs: number;
  /** ms spent inside the hand model */
  detectMs: number;
}

/** GPU is kept only if it is actually fast: on machines where WebGL falls back to software it is hopeless. */
const GPU_OK_MS = 100;
/** how many timed detections (after the warm-up one) before the delegate is judged */
const BENCH_N = 5;
/** ms without a frame callback before we re-arm and fall back to polling */
const FRAME_QUIET_MS = 1500;
/** a single frame this slow means the GPU path is hopeless, judge it at once */
const GPU_BAD_MS = 400;

export class HandTracker {
  video: HTMLVideoElement | null = null;
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private status: ((s: string) => void) | null = null;
  private lastVideoTime = -1;
  private lastTs = 0;
  private lastMediaTime = -1;
  private report: FrameReport | null = null;
  /** when a camera frame last actually arrived (drives the frame-callback watchdog) */
  private lastFrameAt = 0;
  /** the browser offers requestVideoFrameCallback at all */
  private supportsRvfc = false;
  /** a frame callback is currently registered (guards against registering two chains) */
  private pending = false;
  private bench: number[] = [];
  private judged = false;
  aspect = 4 / 3;
  /** Latest hands (for the preview overlay). */
  latest: RawHand[] = [];

  /* diagnostics, read by the overlay */
  /** true when frames are driven by requestVideoFrameCallback instead of polling */
  rvfc = false;
  /** which inference delegate is actually running */
  delegate = "—";
  detectMs = 0;
  ageMs = 0;
  frames = 0;
  skipped = 0;

  async start(video: HTMLVideoElement, onStatus: (s: string) => void): Promise<void> {
    this.video = video;
    this.status = onStatus;

    onStatus("Requesting camera…");
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        "Camera access is not available. On a phone, open this page over https:// (not http:// or file://) and allow camera permission.",
      );
    }
    // 30 fps is what phones actually deliver reliably; asking for 60 makes some cameras pick a worse mode
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 60 }, facingMode: "user" },
      audio: false,
    });
    video.srcObject = this.stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    onStatus("Loading hand model…");
    // Not every browser can stand up the GPU delegate (mobile WebViews in particular). Fall back to the
    // CPU model rather than failing outright — the benchmark below swaps again if the GPU turns out slow.
    try {
      this.landmarker = await this.make("GPU");
    } catch {
      onStatus("GPU unavailable, using CPU…");
      this.landmarker = await this.make("CPU");
    }

    if (video.videoWidth && video.videoHeight) this.aspect = video.videoWidth / video.videoHeight;

    // Read each camera frame the moment it is presented instead of polling the video element from rAF.
    // We re-arm only once the frame has been read, so a frame that shows up while the model is running is
    // never queued up behind it: whatever we process is always the freshest frame the camera has produced.
    this.supportsRvfc = typeof video.requestVideoFrameCallback === "function";
    this.rvfc = this.supportsRvfc;
    this.lastFrameAt = performance.now();
    this.pending = false;
    if (this.supportsRvfc) this.arm();
  }

  private async make(delegate: "GPU" | "CPU"): Promise<HandLandmarker> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    const lm = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
        numHands: 2,
        // Forgiving thresholds: our own debouncing and hysteresis already reject one-frame noise, so it is
        // better to let the model report a marginal hand than to lose it.
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
    });
    this.delegate = delegate;
    return lm;
  }

  /**
   * Registers the next frame callback. Callbacks are one-shot and re-armed from inside the callback, so if
   * one is ever lost the chain dies for good — `pending` lets poll() re-register it after a quiet spell.
   */
  private arm() {
    const v = this.video;
    if (!v || !this.supportsRvfc || this.pending) return;
    this.pending = true;
    v.requestVideoFrameCallback((now, meta) => {
      this.pending = false;
      this.onFrame(now, meta);
    });
  }

  private onFrame(now: number, meta: VideoFrameCallbackMetadata) {
    try {
      // Stamp arrival first: this is about the camera producing a frame, not about whether we could read
      // it. While the model is reloading (the GPU→CPU swap) we cannot read frames, and the watchdog must
      // not mistake that for the callbacks having died.
      this.lastFrameAt = performance.now();
      const v = this.video;
      const lm = this.landmarker;
      if (!v || !lm) return;
      if (meta.mediaTime <= this.lastMediaTime) {
        this.skipped++;
        return;
      }
      this.lastMediaTime = meta.mediaTime;
      this.rvfc = true; // callbacks are alive again after any fallback
      const ageMs = Math.max(0, performance.now() - meta.presentationTime);
      const t0 = performance.now();
      const hands = this.read(v, lm, now);
      const detectMs = performance.now() - t0;
      this.detectMs = detectMs;
      this.ageMs = ageMs;
      if (this.report) this.skipped++; // a newer frame arrived before the last one was picked up
      this.report = { hands, ageMs, detectMs };
      if (hands) this.latest = hands;
      this.noteDetect(detectMs);
    } finally {
      this.arm(); // always keep the frame stream alive, even if we bailed out above
    }
  }

  /**
   * The GPU delegate is the fastest option on real hardware, but where WebGL is software-rendered it can be
   * an order of magnitude slower than the CPU delegate. Time the first few frames and swap if it is hopeless.
   */
  private noteDetect(ms: number) {
    if (this.judged || this.delegate !== "GPU") return;
    this.bench.push(ms);
    if (this.bench.length < 2) return; // the first call includes graph warm-up
    const s = this.bench.slice(1);
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    // a catastrophically slow frame settles it straight away; otherwise wait for a fair sample
    if (s.length < BENCH_N && s.every((v) => v <= GPU_BAD_MS)) return;
    this.judged = true;
    if (avg <= GPU_OK_MS && !s.some((v) => v > GPU_BAD_MS)) return;
    void this.rebuild("CPU", avg);
  }

  private async rebuild(delegate: "GPU" | "CPU", wasMs: number) {
    const old = this.landmarker;
    this.landmarker = null; // frames are dropped (and re-armed) while we swap
    try {
      old?.close();
      this.landmarker = await this.make(delegate);
      this.status?.(
        delegate === "CPU"
          ? `GPU was slow here (${Math.round(wasMs)} ms) — using the faster CPU model`
          : "Using the GPU model",
      );
    } catch {
      // never leave tracking dead: fall back to whatever we can build
      try {
        this.landmarker = await this.make(delegate === "CPU" ? "GPU" : "CPU");
      } catch {
        /* keep trying with whatever is left */
      }
    }
  }

  private read(v: HTMLVideoElement, lm: HandLandmarker, ts: number): RawHand[] | null {
    if (v.readyState < 2) return null;
    if (v.videoWidth && v.videoHeight) this.aspect = v.videoWidth / v.videoHeight;

    const t = ts <= this.lastTs ? this.lastTs + 1 : ts;
    this.lastTs = t;

    let res;
    try {
      res = lm.detectForVideo(v, t);
    } catch {
      return null;
    }
    const hands: RawHand[] = [];
    for (let i = 0; i < res.landmarks.length; i++) {
      const cat = res.handedness?.[i]?.[0];
      hands.push({
        lm: res.landmarks[i].map((p) => ({ x: p.x, y: p.y, z: p.z })),
        world: res.worldLandmarks[i].map((p) => ({ x: p.x, y: p.y, z: p.z })),
        label: cat?.categoryName === "Left" ? "Left" : "Right",
        score: cat?.score ?? 0.8,
      });
    }
    return hands;
  }

  /** Called once per display frame: hands for the newest camera frame, or null when there is nothing new. */
  poll(now: number): FrameReport | null {
    const v = this.video;
    const lm = this.landmarker;
    if (!v || !lm || v.readyState < 2) return null;

    if (this.supportsRvfc) {
      const r = this.report;
      this.report = null;
      if (r) {
        this.frames++;
        return r;
      }
      // No callback lately. If the camera is clearly producing frames, re-arm (a callback can be lost, and
      // one-shot callbacks only re-arm from inside themselves) and read a frame ourselves so tracking goes
      // on. This is what keeps a browser with broken frame callbacks working instead of showing no hands.
      if (now - this.lastFrameAt > FRAME_QUIET_MS && v.currentTime > this.lastVideoTime) {
        this.rvfc = false;
        this.pending = false;
        this.arm();
      } else {
        return null;
      }
    }

    // polling path: browsers without frame callbacks, and the fallback above
    if (v.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = v.currentTime;
    const t0 = performance.now();
    const hands = this.read(v, lm, now);
    const detectMs = performance.now() - t0;
    this.detectMs = detectMs;
    this.ageMs = 0;
    this.frames++;
    if (hands) this.latest = hands;
    this.noteDetect(detectMs);
    return { hands, ageMs: 0, detectMs };
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.video = null;
    this.report = null;
    this.status = null;
  }
}
