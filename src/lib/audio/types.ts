/** Tipos del pipeline de preparación de audio por toma (métricas v2 sección 2). */

export type CaptureTrackSettings = {
  autoGainControl?: boolean | null;
  noiseSuppression?: boolean | null;
  echoCancellation?: boolean | null;
  sampleRate?: number | null;
  channelCount?: number | null;
};

export type VoiceSegment = {
  id: string;
  inicioMs: number;
  finMs: number;
  uncertain?: boolean;
};

export type CaptureIncident =
  | "silencio"
  | "saturacion_severa"
  | "archivo_incompleto"
  | "decode_fallido"
  | "sin_voz_clara"
  | "incertidumbre_vad";

export type TakeAnalysis = {
  takeId: string;
  lineId: string;
  sampleRate: number;
  durationMs: number;
  /** Demora hasta el primer tramo con voz (ms). */
  demoraEntradaMs: number | null;
  /** Silencios internos entre tramos de voz (ms). */
  silenciosInternosMs: number[];
  /** Fin del último tramo con voz (ms). */
  finParlamentoMs: number | null;
  segmentos: VoiceSegment[];
  /** Mediana dBFS de ventanas con voz. */
  nivelMedianaDbfs: number | null;
  /** Fondo estimado en dBFS, o null si no hay intervalo fiable. */
  fondoDbfs: number | null;
  saturacionSevera: boolean;
  /** Fracción de muestras próximas al máximo digital. */
  fraccionCercaMaximo: number;
  incidencias: CaptureIncident[];
  captureSettings: CaptureTrackSettings | null;
  /** Reloj monotónico del turno (performance.now). */
  turnOpenedAtMs: number | null;
  turnClosedAtMs: number | null;
};

export type AnalyzedTake = {
  analysis: TakeAnalysis;
  /** WAV PCM mono 16-bit 16 kHz (bytes reales). */
  wavBlob: Blob;
  pcmMono: Float32Array;
  pcmSampleRate: number;
};
