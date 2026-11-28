/**
 * Puntuación local de Ritmo y Proyección (especificación v2 sección 3).
 * No modifica scoreRehearsal / Memorización.
 */
import type { TakeAnalysis } from "./types.ts";

export type MetricStatus =
  | "ok"
  | "sin_pauta_ritmo"
  | "sin_referencia_fiable"
  | "sin_audio"
  | "sin_evaluar"
  | "muestra_parcial";

export type LocalMetricResult = {
  value: number | null;
  status: MetricStatus;
  motivo: string | null;
  /** Detalle por línea / toma. */
  details: Array<Record<string, unknown>>;
};

/** Banda [L, U] y tolerancia exterior T > 0. */
export function scoreInBand(x: number, L: number, U: number, T: number): number {
  const distancia = Math.max(L - x, 0, x - U);
  return Math.round(100 * Math.max(0, 1 - distancia / Math.max(T, 1e-9)));
}

export function duracionParlamentoMs(analysis: TakeAnalysis): number | null {
  if (analysis.demoraEntradaMs == null || analysis.finParlamentoMs == null) return null;
  return Math.max(0, analysis.finParlamentoMs - analysis.demoraEntradaMs);
}

export function tiempoConVozMs(analysis: TakeAnalysis): number {
  return analysis.segmentos.reduce((sum, s) => sum + Math.max(0, s.finMs - s.inicioMs), 0);
}

export function palabrasPorMinuto(
  palabras: number,
  duracionParlamentoMsValue: number,
): number | null {
  if (duracionParlamentoMsValue <= 0 || palabras <= 0) return null;
  const seg = duracionParlamentoMsValue / 1000;
  return (60 * palabras) / seg;
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Ritmo: duración del parlamento y cadencia.
 * Sin pauta de dirección, usa banda estimada por palabras (120 ppm ±40 %, tolerancia 50 % de la duración esperada).
 */
export function scoreRhythmLocal(input: {
  takes: TakeAnalysis[];
  spokenByLineId?: Record<string, string | null | undefined>;
}): LocalMetricResult {
  const { takes, spokenByLineId = {} } = input;
  if (!takes.length) {
    return { value: null, status: "sin_audio", motivo: "no hay tomas analizadas", details: [] };
  }

  const details: Array<Record<string, unknown>> = [];
  const scores: number[] = [];

  for (const take of takes) {
    const dur = duracionParlamentoMs(take);
    const voz = tiempoConVozMs(take);
    const spoken = spokenByLineId[take.lineId] ?? "";
    const palabras = countWords(spoken);
    const ppm = dur != null ? palabrasPorMinuto(palabras, dur) : null;

    if (dur == null || dur < 80) {
      details.push({
        lineId: take.lineId,
        takeId: take.takeId,
        status: "sin_audio",
        duracionParlamentoMs: dur,
        tiempoConVozMs: voz,
      });
      continue;
    }

    // Pauta estimada: ~120 palabras/min → duración esperada.
    const expectedMs = palabras > 0 ? (palabras / 120) * 60_000 : 4_000;
    const L = expectedMs * 0.7;
    const U = expectedMs * 1.4;
    const T = Math.max(500, expectedMs * 0.5);
    const value = scoreInBand(dur, L, U, T);
    scores.push(value);
    details.push({
      lineId: take.lineId,
      takeId: take.takeId,
      duracionParlamentoMs: dur,
      tiempoConVozMs: voz,
      demoraEntradaMs: take.demoraEntradaMs,
      silenciosInternosMs: take.silenciosInternosMs,
      palabrasPorMinuto: ppm,
      pauta: "estimada_palabras",
      value,
    });
  }

  if (!scores.length) {
    return {
      value: null,
      status: "sin_pauta_ritmo",
      motivo: "sin tramos de voz utilizables",
      details,
    };
  }

  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  return {
    value: avg,
    status: scores.length < takes.length ? "muestra_parcial" : "ok",
    motivo: "pauta estimada por palabras (120 ppm)",
    details,
  };
}

export type ProjectionReference = {
  nivelMedianaDbfs: number;
  capturedAt: string;
  /** Ajustes de captura al grabar la referencia. */
  autoGainControl?: boolean | null;
};

/**
 * Proyección: diferencia dB vs referencia del mismo actor/micrófono.
 * Banda objetivo ilustrativa [-3, +3] dB con tolerancia 6 dB.
 */
export function scoreProjectionLocal(input: {
  takes: TakeAnalysis[];
  reference: ProjectionReference | null;
}): LocalMetricResult {
  const { takes, reference } = input;
  if (!takes.length) {
    return { value: null, status: "sin_audio", motivo: "no hay tomas analizadas", details: [] };
  }
  if (!reference || !Number.isFinite(reference.nivelMedianaDbfs)) {
    return {
      value: null,
      status: "sin_referencia_fiable",
      motivo: "falta la frase de referencia de proyección",
      details: takes.map((t) => ({
        lineId: t.lineId,
        takeId: t.takeId,
        nivelMedianaDbfs: t.nivelMedianaDbfs,
      })),
    };
  }

  const details: Array<Record<string, unknown>> = [];
  const scores: number[] = [];

  for (const take of takes) {
    if (take.saturacionSevera) {
      details.push({
        lineId: take.lineId,
        takeId: take.takeId,
        status: "sin_referencia_fiable",
        motivo: "saturacion_severa",
      });
      continue;
    }
    if (take.nivelMedianaDbfs == null) {
      details.push({
        lineId: take.lineId,
        takeId: take.takeId,
        status: "sin_audio",
        motivo: "sin nivel de voz",
      });
      continue;
    }
    const agc = take.captureSettings?.autoGainControl;
    if (agc === true && reference.autoGainControl === false) {
      details.push({
        lineId: take.lineId,
        takeId: take.takeId,
        status: "sin_referencia_fiable",
        motivo: "ganancia automática activa",
      });
      continue;
    }

    const delta = take.nivelMedianaDbfs - reference.nivelMedianaDbfs;
    const value = scoreInBand(delta, -3, 3, 6);
    const margenFondo = take.fondoDbfs != null ? take.nivelMedianaDbfs - take.fondoDbfs : null;
    scores.push(value);
    details.push({
      lineId: take.lineId,
      takeId: take.takeId,
      nivelMedianaDbfs: take.nivelMedianaDbfs,
      nivelReferenciaDbfs: reference.nivelMedianaDbfs,
      deltaDb: delta,
      margenFondoDb: margenFondo,
      value,
    });
  }

  if (!scores.length) {
    return {
      value: null,
      status: "sin_referencia_fiable",
      motivo: "ninguna toma comparable con la referencia",
      details,
    };
  }

  return {
    value: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
    status: scores.length < takes.length ? "muestra_parcial" : "ok",
    motivo: null,
    details,
  };
}
