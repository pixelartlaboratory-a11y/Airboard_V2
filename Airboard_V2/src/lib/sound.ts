// Tiny synthesised typing sounds (no audio files needed).

export type Sfx = "key" | "space" | "enter" | "back" | "shift" | "lang";

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

/** Call from a user gesture (a click) so the browser lets us make sound later on. */
export function initAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* no audio available */
  }
}

function noiseBuffer(c: AudioContext): AudioBuffer {
  if (noise) return noise;
  const n = Math.floor(c.sampleRate * 0.12);
  noise = c.createBuffer(1, n, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

/** a short filtered noise burst (the "click" of a key) */
function click(c: AudioContext, t: number, freq: number, q: number, dur: number, vol: number) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t, Math.random() * 0.05);
  src.stop(t + dur + 0.02);
}

/** a short falling sine (the "thock" of a key bottoming out) */
function thump(c: AudioContext, t: number, from: number, to: number, dur: number, vol: number, type: OscillatorType = "sine") {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function playSfx(kind: Sfx) {
  const c = ctx;
  if (!c || c.state !== "running") return;
  const t = c.currentTime;
  const j = 0.92 + Math.random() * 0.16; // every press sounds a little different
  switch (kind) {
    case "key":
      click(c, t, 2600 * j, 1.1, 0.05, 0.45);
      thump(c, t, 210 * j, 95, 0.06, 0.22);
      break;
    case "space":
      click(c, t, 1100 * j, 0.9, 0.08, 0.4);
      thump(c, t, 150 * j, 70, 0.1, 0.3);
      break;
    case "enter":
      click(c, t, 1700 * j, 0.9, 0.07, 0.42);
      thump(c, t, 170 * j, 80, 0.1, 0.3);
      thump(c, t + 0.07, 880, 880, 0.08, 0.06, "triangle");
      break;
    case "back":
      click(c, t, 3200 * j, 1.2, 0.04, 0.38);
      thump(c, t, 260 * j, 120, 0.05, 0.18);
      break;
    case "shift":
      click(c, t, 2000 * j, 1, 0.04, 0.3);
      break;
    case "lang":
      thump(c, t, 660, 660, 0.09, 0.14, "triangle");
      thump(c, t + 0.09, 990, 990, 0.12, 0.14, "triangle");
      break;
  }
}
