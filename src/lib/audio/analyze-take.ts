import { analyzeLevels, voiceMaskFromSegments } from "./levels.ts";
import { decodeBlobToPcm, readCaptureSettings } from "./pcm.ts";
import type { AnalyzedTake, CaptureIncident, CaptureTrackSettings, TakeAnalysis } from "./types.ts";
import { detectVoiceActivity } from "./vad.ts";
import { encodeWavMono16kBlob } from "./wav-encode.ts";

export type AnalyzeTakeInput = {
  takeId: string;
  lineId: string;
  samples: Float32Array;
  sampleRate: number;
  captureSettings?: CaptureTrackSettings | null;
  turnOpenedAtMs?: number | null;
  turnClosedAtMs?: number | null;
};

/**
 * Analiza PCM ya decodificado (usable en pruebas Node y en el navegador).
 */
export function analyzePcmTake(input: AnalyzeTakeInput): AnalyzedTake {
  const { takeId, lineId, samples, sampleRate } = input;
  const durationMs =
    samples.length && sampleRate > 0 ? Math.round((samples.length / sampleRate) * 1000) : 0;
  const incidencias: CaptureIncident[] = [];

  if (!samples.length) {
    incidencias.push("archivo_incompleto");
  }

  const vad = detectVoiceActivity(samples, sampleRate);
  if (vad.uncertain) incidencias.push("incertidumbre_vad");
  if (!vad.segmentos.length && samples.length) incidencias.push("silencio");
  if (!vad.segmentos.length && samples.length) incidencias.push("sin_voz_clara");

  const mask = voiceMaskFromSegments(durationMs || 1, vad.segmentos);
  const levels = analyzeLevels(samples, sampleRate, mask);
  if (levels.saturacionSevera) incidencias.push("saturacion_severa");

  const analysis: TakeAnalysis = {
    takeId,
    lineId,
    sampleRate,
    durationMs,
    demoraEntradaMs: vad.demoraEntradaMs,
    silenciosInternosMs: vad.silenciosInternosMs,
    finParlamentoMs: vad.finParlamentoMs,
    segmentos: vad.segmentos,
    nivelMedianaDbfs: levels.nivelMedianaDbfs,
    fondoDbfs: levels.fondoDbfs,
    saturacionSevera: levels.saturacionSevera,
    fraccionCercaMaximo: levels.fraccionCercaMaximo,
    incidencias: [...new Set(incidencias)],
    captureSettings: input.captureSettings ?? null,
    turnOpenedAtMs: input.turnOpenedAtMs ?? null,
    turnClosedAtMs: input.turnClosedAtMs ?? null,
  };

  const wavBlob = encodeWavMono16kBlob(samples, sampleRate || 16_000);
  return {
    analysis,
    wavBlob,
    pcmMono: samples,
    pcmSampleRate: sampleRate,
  };
}

export type AnalyzeBlobInput = {
  takeId: string;
  lineId: string;
  blob: Blob;
  track?: MediaStreamTrack | null;
  turnOpenedAtMs?: number | null;
  turnClosedAtMs?: number | null;
};

/**
 * Decodifica el blob de MediaRecorder y prepara análisis + WAV 16 kHz.
 * Pensado para correr en segundo plano sin bloquear el avance del ensayo.
 */
export async function analyzeTakeBlob(input: AnalyzeBlobInput): Promise<AnalyzedTake> {
  const captureSettings = readCaptureSettings(input.track ?? null);
  try {
    const decoded = await decodeBlobToPcm(input.blob);
    return analyzePcmTake({
      takeId: input.takeId,
      lineId: input.lineId,
      samples: decoded.samples,
      sampleRate: decoded.sampleRate,
      captureSettings,
      turnOpenedAtMs: input.turnOpenedAtMs,
      turnClosedAtMs: input.turnClosedAtMs,
    });
  } catch {
    const empty = new Float32Array(0);
    const failed = analyzePcmTake({
      takeId: input.takeId,
      lineId: input.lineId,
      samples: empty,
      sampleRate: 16_000,
      captureSettings,
      turnOpenedAtMs: input.turnOpenedAtMs,
      turnClosedAtMs: input.turnClosedAtMs,
    });
    failed.analysis.incidencias = [
      ...new Set<CaptureIncident>([
        ...failed.analysis.incidencias,
        "decode_fallido",
        "archivo_incompleto",
      ]),
    ];
    return failed;
  }
}

export function createTakeId(lineId: string): string {
  const short = lineId.replace(/[^a-zA-Z0-9]/g, "").slice(-6) || "line";
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}`;
  return `T-${short}-${rand}`;
}
