import assert from "node:assert/strict";
import {
  buildMetricBars,
  LOCAL_AUDIO_DISCLAIMER,
  overallFromBars,
  resolveMemorizationMetric,
  TEXT_FALLBACK_DISCLAIMER,
} from "./metrics-display.ts";

function expect(condition: unknown, label: string) {
  assert.ok(condition, label);
  console.log(`OK ${label}`);
}

const lectura = buildMetricBars({
  mode: "lectura",
  memorization: 80,
  clarity: 0,
  expression: 0,
  rhythm: 0,
  projection: 0,
});
expect(
  lectura.find((b) => b.key === "memorization")?.display === "No aplica",
  "lectura → Memorización No aplica",
);

const sinTrans = buildMetricBars({
  mode: "individual",
  memorization: 0,
  clarity: 50,
  expression: 50,
  rhythm: 50,
  projection: 50,
  metricsV2: {
    memorization: { value: null, status: "sin_transcripcion", motivo: "sin STT" },
    clarity: { value: null, status: "sin_evaluar", motivo: "sin STT", evaluated: 0, attempted: 2 },
    expression: {
      value: null,
      status: "sin_evaluar",
      motivo: "sin STT",
      evaluated: 0,
      attempted: 2,
    },
    rhythm: { value: 50, status: "ok", motivo: null },
    projection: { value: null, status: "sin_referencia_fiable", motivo: "sin referencia" },
  },
});
expect(
  sinTrans.find((b) => b.key === "memorization")?.display === "Sin transcripción",
  "Sin transcripción",
);
expect(
  sinTrans.find((b) => b.key === "clarity")?.display === "Sin evaluar",
  "claridad sin evaluar",
);
expect(
  sinTrans.find((b) => b.key === "projection")?.display === "Sin referencia fiable",
  "Sin referencia fiable",
);

const partial = buildMetricBars({
  mode: "individual",
  memorization: 90,
  clarity: 75,
  expression: 100,
  rhythm: 80,
  projection: 70,
  metricsV2: {
    memorization: { value: 90, status: "ok", motivo: null },
    clarity: {
      value: 75,
      status: "muestra_parcial",
      motivo: "6 de 10",
      evaluated: 6,
      attempted: 10,
    },
    expression: { value: 100, status: "ok", motivo: null, evaluated: 10, attempted: 10 },
    rhythm: { value: 80, status: "ok", motivo: null },
    projection: { value: 70, status: "ok", motivo: null },
    coveragePartial: true,
  },
});
const clarity = partial.find((b) => b.key === "clarity");
expect(clarity?.display === "75%", "claridad con valor");
expect(clarity?.detail?.includes("6 de 10") === true, "cobertura en detalle");

const overall = overallFromBars(partial, 83, true);
expect(overall.label === "Muestra parcial", "nota global Muestra parcial");

const consejos = buildMetricBars({
  mode: "individual",
  memorization: 80,
  clarity: 80,
  expression: 70,
  rhythm: 60,
  projection: 50,
  metricsV2: { interpretationMode: "consejos" },
});
expect(
  consejos.find((b) => b.key === "clarity")?.detail === LOCAL_AUDIO_DISCLAIMER,
  "aviso local en Claridad (consejos)",
);
expect(
  consejos.find((b) => b.key === "expression")?.detail === LOCAL_AUDIO_DISCLAIMER,
  "aviso local en Expresión (consejos)",
);

const rubricaFallback = buildMetricBars({
  mode: "individual",
  memorization: 80,
  clarity: 80,
  expression: 70,
  rhythm: 60,
  projection: 50,
  metricsV2: { interpretationMode: "rubrica" },
});
expect(
  rubricaFallback.find((b) => b.key === "clarity")?.detail === TEXT_FALLBACK_DISCLAIMER,
  "respaldo texto en Claridad (rúbrica sin Gemini)",
);
expect(
  rubricaFallback.find((b) => b.key === "expression")?.detail === TEXT_FALLBACK_DISCLAIMER,
  "respaldo texto en Expresión (rúbrica sin Gemini)",
);

expect(
  resolveMemorizationMetric({
    isLectura: true,
    acceptedCount: 0,
    finalTranscriptCount: 0,
    sttError: null,
    hasSpokenNote: false,
    memorization: 0,
    skipped: 0,
    finishReason: "manual",
  }).status === "no_aplica",
  "resolve: lectura → no_aplica",
);

expect(
  resolveMemorizationMetric({
    isLectura: false,
    acceptedCount: 0,
    finalTranscriptCount: 0,
    sttError: "micrófono bloqueado",
    hasSpokenNote: false,
    memorization: 0,
    skipped: 0,
    finishReason: "manual",
  }).status === "sin_transcripcion",
  "resolve: error STT → sin_transcripcion",
);

const omit = resolveMemorizationMetric({
  isLectura: false,
  acceptedCount: 0,
  finalTranscriptCount: 0,
  sttError: null,
  hasSpokenNote: false,
  memorization: 0,
  skipped: 2,
  finishReason: "manual",
});
expect(
  omit.status === "ok" && omit.motivo === "omisión registrada",
  "resolve: sin hablar → omisión",
);

const mismatch = resolveMemorizationMetric({
  isLectura: false,
  acceptedCount: 0,
  finalTranscriptCount: 3,
  sttError: null,
  hasSpokenNote: true,
  memorization: 0,
  skipped: 0,
  finishReason: "manual",
});
expect(
  mismatch.status === "ok" && mismatch.motivo === "intentos sin coincidencia",
  "resolve: texto sin coincidencia",
);

const incomplete = resolveMemorizationMetric({
  isLectura: false,
  acceptedCount: 2,
  finalTranscriptCount: 3,
  sttError: "red perdida",
  hasSpokenNote: true,
  memorization: 40,
  skipped: 0,
  finishReason: "done",
});
expect(
  incomplete.status === "ok" && incomplete.motivo === "evidencia incompleta",
  "resolve: STT falló en una línea",
);

const sinTransOverall = overallFromBars(sinTrans, 0, false);
expect(
  sinTransOverall.score !== null && sinTransOverall.label === "Perfil parcial",
  "sin transcripción → perfil parcial sin promediar claridad/expresión nulas",
);

console.log("METRICS DISPLAY TESTS PASSED");
