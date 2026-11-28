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

/** Acotaciones que justifican silencios internos (no se castigan en Ritmo). */
export function hasPauseDirection(cue: string | null | undefined): boolean {
  if (!cue?.trim()) return false;
  return /\b(pausas?|silencios?|dudas?|suspir\w*|calla\w*|espera\w*|respir\w*|queda\s+en\s+silencio)\b/i.test(
    cue,
  );
}

/**
 * Ritmo: duración del parlamento y cadencia.
 * Banda sin castigo: 90–170 palabras/min; líneas cortas (1–3 palabras): 0,4–3 s.
 */
export function scoreRhythmLocal(input: {
  takes: TakeAnalysis[];
  spokenByLineId?: Record<string, string | null | undefined>;
  /** Acotaciones / cues por lineId (solo líneas del actor). */
  cueByLineId?: Record<string, string | null | undefined>;
}): LocalMetricResult {
  const { takes, spokenByLineId = {}, cueByLineId = {} } = input;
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
    const cue = cueByLineId[take.lineId] ?? "";
    const pauseCue = hasPauseDirection(cue);
    // Con acotación de pausa, la medida de ritmo usa solo el tiempo con voz.
    const measuredMs = pauseCue && voz > 0 ? voz : dur;
    const ppm = measuredMs != null ? palabrasPorMinuto(palabras, measuredMs) : null;

    if (measuredMs == null || measuredMs < 80) {
      details.push({
        lineId: take.lineId,
        takeId: take.takeId,
        status: "sin_audio",
        duracionParlamentoMs: dur,
        tiempoConVozMs: voz,
        demoraEntradaMs: take.demoraEntradaMs,
        silenciosInternosMs: take.silenciosInternosMs,
        palabrasPorMinuto: ppm,
        pauseCue,
      });
      continue;
    }

    let L: number;
    let U: number;
    let expectedMs: number;
    let pauta: string;

    if (palabras >= 1 && palabras <= 3) {
      // Líneas muy cortas: banda fija de duración.
      L = 400;
      U = 3_000;
      expectedMs = (L + U) / 2;
      pauta = "corta_0.4_3s";
    } else if (palabras > 0) {
      // Sin castigo entre 90 y 170 ppm → duración L = n/170 min, U = n/90 min.
      L = (palabras / 170) * 60_000;
      U = (palabras / 90) * 60_000;
      expectedMs = (palabras / 120) * 60_000;
      pauta = "banda_90_170_ppm";
    } else {
      L = 400;
      U = 3_000;
      expectedMs = (L + U) / 2;
      pauta = "sin_palabras_estimada";
    }

    const T = Math.max(1_000, 0.6 * expectedMs);
    const value = scoreInBand(measuredMs, L, U, T);
    scores.push(value);
    details.push({
      lineId: take.lineId,
      takeId: take.takeId,
      duracionParlamentoMs: dur,
      tiempoConVozMs: voz,
      measuredMs,
      demoraEntradaMs: take.demoraEntradaMs,
      silenciosInternosMs: take.silenciosInternosMs,
      palabras,
      palabrasPorMinuto: ppm,
      pauseCue,
      pauta,
      bandaMs: { L: Math.round(L), U: Math.round(U), T: Math.round(T) },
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
    motivo: "pauta 90–170 ppm (cortas 0,4–3 s)",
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
