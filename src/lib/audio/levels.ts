import { VAD_WINDOW_MS } from "./vad.ts";

const EPS = 1e-12;
/** |sample| por encima de esto cuenta como cerca del máximo digital. */
const NEAR_CLIP = 0.98;
/** Ventanas consecutivas cerca del clip para saturación severa. */
const SATURATION_WINDOWS = 5;

export type LevelAnalysis = {
  /** dBFS por ventana de 20 ms. */
  windowDbfs: number[];
  /** Mediana dBFS solo de ventanas con voz (índices en voiceWindowMask). */
  nivelMedianaDbfs: number | null;
  fondoDbfs: number | null;
  saturacionSevera: boolean;
  fraccionCercaMaximo: number;
};

function rmsToDbfs(rms: number): number {
  return 20 * Math.log10(Math.max(EPS, rms));
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  }
  return sorted[mid] ?? null;
}

/**
 * RMS/dBFS por ventana, saturación sostenida y fondo estimado en ventanas sin voz.
 */
export function analyzeLevels(
  samples: Float32Array,
  sampleRate: number,
  voiceWindowMask: boolean[],
  windowMs: number = VAD_WINDOW_MS,
): LevelAnalysis {
  if (!samples.length || sampleRate <= 0) {
    return {
      windowDbfs: [],
      nivelMedianaDbfs: null,
      fondoDbfs: null,
      saturacionSevera: false,
      fraccionCercaMaximo: 0,
    };
  }

  const windowSize = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const windowCount = Math.ceil(samples.length / windowSize);
  const windowDbfs: number[] = [];
  const voiceDbfs: number[] = [];
  const silenceDbfs: number[] = [];
  let nearClip = 0;
  let satRun = 0;
  let saturacionSevera = false;

  for (let w = 0; w < windowCount; w += 1) {
    const start = w * windowSize;
    const end = Math.min(samples.length, start + windowSize);
    let sumSq = 0;
    let nearInWindow = 0;
    for (let i = start; i < end; i += 1) {
      const v = samples[i] ?? 0;
      sumSq += v * v;
      if (Math.abs(v) >= NEAR_CLIP) {
        nearClip += 1;
        nearInWindow += 1;
      }
    }
    const n = Math.max(1, end - start);
    const rms = Math.sqrt(sumSq / n);
    const dbfs = rmsToDbfs(rms);
    windowDbfs.push(dbfs);

    const isVoice = voiceWindowMask[w] === true;
    if (isVoice) voiceDbfs.push(dbfs);
    else silenceDbfs.push(dbfs);

    // Saturación: meseta de ventanas con muchas muestras cerca del máximo.
    if (nearInWindow / n >= 0.35) {
      satRun += 1;
      if (satRun >= SATURATION_WINDOWS) saturacionSevera = true;
    } else {
      satRun = 0;
    }
  }

  return {
    windowDbfs,
    nivelMedianaDbfs: median(voiceDbfs),
    // Fondo: mediana de silencios solo si hay al menos ~100 ms de ambiente.
    fondoDbfs: silenceDbfs.length >= 5 ? median(silenceDbfs) : null,
    saturacionSevera,
    fraccionCercaMaximo: samples.length ? nearClip / samples.length : 0,
  };
}

/** Construye máscara de ventanas con voz a partir de segmentos en ms. */
export function voiceMaskFromSegments(
  durationMs: number,
  segmentos: Array<{ inicioMs: number; finMs: number }>,
  windowMs: number = VAD_WINDOW_MS,
): boolean[] {
  const windowCount = Math.max(1, Math.ceil(durationMs / windowMs));
  const mask = new Array<boolean>(windowCount).fill(false);
  for (const seg of segmentos) {
    const from = Math.max(0, Math.floor(seg.inicioMs / windowMs));
    const to = Math.min(windowCount, Math.ceil(seg.finMs / windowMs));
    for (let w = from; w < to; w += 1) mask[w] = true;
  }
  return mask;
}
