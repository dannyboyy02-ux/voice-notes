import "server-only";
import { join } from "node:path";
import type { InferenceSession } from "onnxruntime-node";

/**
 * How a voice sounds, as 512 numbers: two clips of one person point the same way, two people's do not.
 * The model is CAM++ from WeSpeaker, trained on VoxCeleb (Apache-2.0, models/README.md). It runs here, on
 * this app's own server, and the audio goes nowhere else.
 */
export const RATE = 16_000;
const MODEL_FILE = join(process.cwd(), "models", "voice.onnx");

const FRAME = 400, STEP = 160, FFT = 512, BANDS = 80;
const WINDOW = Float64Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
const COS = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT));
const SIN = Float64Array.from({ length: FFT / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / FFT));
const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);

/** For each of the 80 bands, the first frequency it covers and how much of each from there. */
const FILTERS = (() => {
  const low = mel(20), width = (mel(RATE / 2) - low) / (BANDS + 1);
  return Array.from({ length: BANDS }, (_, b) => {
    const left = low + b * width;
    let from = -1;
    const weights: number[] = [];
    for (let i = 0; i < FFT / 2; i++) {
      const m = mel((i * RATE) / FFT);
      if (m <= left || m >= left + 2 * width) continue;
      if (from < 0) from = i;
      weights.push(m <= left + width ? (m - left) / width : (left + 2 * width - m) / width);
    }
    return { from, weights };
  });
})();

function fft(re: Float64Array, im: Float64Array) {
  for (let i = 1, j = 0; i < FFT; i++) {
    let bit = FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const r = re[i]; re[i] = re[j]; re[j] = r; const m = im[i]; im[i] = im[j]; im[j] = m; }
  }
  for (let size = 2; size <= FFT; size <<= 1) {
    const half = size >> 1, stride = FFT / size;
    for (let at = 0; at < FFT; at += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * stride], s = SIN[k * stride], a = at + k, b = a + half;
        const r = re[b] * c - im[b] * s, m = re[b] * s + im[b] * c;
        re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m;
      }
    }
  }
}

/** Loudness in 80 bands, 100 times a second, less each band's average: what the model was trained on (Kaldi's "fbank"). */
export function bands(sound: Int16Array): Float32Array {
  const frames = Math.max(0, 1 + Math.floor((sound.length - FRAME) / STEP));
  const out = new Float32Array(frames * BANDS);
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  for (let f = 0; f < frames; f++) {
    const at = f * STEP;
    let mean = 0;
    for (let i = 0; i < FRAME; i++) mean += sound[at + i];
    mean /= FRAME;
    re.fill(0); im.fill(0);
    for (let i = 0; i < FRAME; i++) re[i] = (sound[at + i] - mean - 0.97 * (sound[at + Math.max(0, i - 1)] - mean)) * WINDOW[i];
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
      const { from, weights } = FILTERS[b];
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i] * (re[from + i] ** 2 + im[from + i] ** 2);
      out[f * BANDS + b] = Math.log(Math.max(sum, 1.1920929e-7));
    }
  }
  for (let b = 0; b < BANDS; b++) {
    let mean = 0;
    for (let f = 0; f < frames; f++) mean += out[f * BANDS + b];
    mean /= frames;
    for (let f = 0; f < frames; f++) out[f * BANDS + b] -= mean;
  }
  return out;
}

let model: Promise<InferenceSession> | null = null;

/** The voice in a clip of one person speaking, as a direction of length 1. */
export async function printOf(sound: Int16Array): Promise<Float32Array> {
  // Loaded once, and only when there is something to listen to.
  const { InferenceSession, Tensor } = await import("onnxruntime-node");
  model ??= InferenceSession.create(MODEL_FILE);
  model.catch(() => { model = null; });
  const session = await model;
  const x = bands(sound);
  const out = await session.run({ [session.inputNames[0]]: new Tensor("float32", x, [1, x.length / BANDS, BANDS]) });
  const v = out[session.outputNames.at(-1)!].data as Float32Array;
  const length = Math.hypot(...v);
  return Float32Array.from(v, (n) => n / length);
}

/** A print as it is kept in the database, and back. */
export const packPrint = (print: Float32Array) => Buffer.from(print.buffer, print.byteOffset, print.byteLength).toString("base64");
