import assert from "node:assert/strict";
import { buildMetricBars, overallFromBars } from "./metrics-display.ts";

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
    rhythm: { value: 50, status: "ok", motivo: null },
    projection: { value: null, status: "sin_referencia_fiable", motivo: "sin referencia" },
  },
});
expect(
  sinTrans.find((b) => b.key === "memorization")?.display === "Sin transcripción",
  "Sin transcripción",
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

console.log("METRICS DISPLAY TESTS PASSED");
