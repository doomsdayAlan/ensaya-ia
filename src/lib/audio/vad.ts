import type { VoiceSegment } from "./types.ts";

export const VAD_WINDOW_MS = 20;

/** Umbral RMS relativo para voz (ajustable; susurros marcan incertidumbre). */
const VOICE_RMS = 0.012;
const UNCERTAIN_RMS = 0.005;
/** Histéresis: ventanas mínimas para abrir/cerrar un tramo. */
const OPEN_WINDOWS = 2;
const CLOSE_WINDOWS = 3;

export type VadResult = {
  segmentos: VoiceSegment[];
  demoraEntradaMs: number | null;
  silenciosInternosMs: number[];
  finParlamentoMs: number | null;
  uncertain: boolean;
};

function windowRms(samples: Float32Array, start: number, end: number): number {
  let sumSq = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i += 1) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / n);
}

/**
 * Detector de actividad de voz por ventanas de 20 ms sobre PCM mono float32 [-1, 1].
 */
export function detectVoiceActivity(
  samples: Float32Array,
  sampleRate: number,
  windowMs: number = VAD_WINDOW_MS,
): VadResult {
  if (!samples.length || sampleRate <= 0) {
    return {
      segmentos: [],
      demoraEntradaMs: null,
      silenciosInternosMs: [],
      finParlamentoMs: null,
      uncertain: true,
    };
  }

  const windowSize = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const windowCount = Math.ceil(samples.length / windowSize);
  const strength: Array<"voice" | "uncertain" | "silence"> = [];

  for (let w = 0; w < windowCount; w += 1) {
    const start = w * windowSize;
    const end = Math.min(samples.length, start + windowSize);
    const rms = windowRms(samples, start, end);
    if (rms >= VOICE_RMS) strength.push("voice");
    else if (rms >= UNCERTAIN_RMS) strength.push("uncertain");
    else strength.push("silence");
  }

  const active = strength.map((s) => s !== "silence");
  const smoothed = new Array<boolean>(windowCount).fill(false);
  let inSpeech = false;
  let voiceRun = 0;
  let silenceRun = 0;

  for (let w = 0; w < windowCount; w += 1) {
    if (active[w]) {
      silenceRun = 0;
      voiceRun += 1;
      if (!inSpeech && voiceRun >= OPEN_WINDOWS) {
        inSpeech = true;
        for (let k = w - OPEN_WINDOWS + 1; k <= w; k += 1) {
          if (k >= 0) smoothed[k] = true;
        }
      } else if (inSpeech) {
        smoothed[w] = true;
      }
    } else {
      voiceRun = 0;
      if (inSpeech) {
        silenceRun += 1;
        if (silenceRun >= CLOSE_WINDOWS) {
          inSpeech = false;
          silenceRun = 0;
        } else {
          smoothed[w] = true;
        }
      }
    }
  }

  const segmentos: VoiceSegment[] = [];
  let segStart: number | null = null;
  let segUncertain = false;
  let anyUncertain = false;

  const flush = (endWindow: number) => {
    if (segStart == null) return;
    segmentos.push({
      id: `S${segmentos.length + 1}`,
      inicioMs: Math.round(segStart * windowMs),
      finMs: Math.round(endWindow * windowMs),
      uncertain: segUncertain || undefined,
    });
    if (segUncertain) anyUncertain = true;
    segStart = null;
    segUncertain = false;
  };

  for (let w = 0; w < windowCount; w += 1) {
    if (smoothed[w]) {
      if (segStart == null) segStart = w;
      if (strength[w] === "uncertain") segUncertain = true;
    } else {
      flush(w);
    }
  }
  flush(windowCount);

  const demoraEntradaMs = segmentos[0]?.inicioMs ?? null;
  const finParlamentoMs = segmentos.length
    ? (segmentos[segmentos.length - 1]?.finMs ?? null)
    : null;
  const silenciosInternosMs: number[] = [];
  for (let i = 1; i < segmentos.length; i += 1) {
    const prev = segmentos[i - 1]!;
    const cur = segmentos[i]!;
    silenciosInternosMs.push(Math.max(0, cur.inicioMs - prev.finMs));
  }

  return {
    segmentos,
    demoraEntradaMs,
    silenciosInternosMs,
    finParlamentoMs,
    uncertain: anyUncertain || strength.some((s) => s === "uncertain"),
  };
}
