import { scoreInBand, scoreProjectionLocal, scoreRhythmLocal } from "./score-local.ts";
import type { TakeAnalysis } from "./types.ts";

let failed = 0;

function assert(ok: boolean, label: string, detail?: unknown) {
  if (ok) {
    console.log(`OK ${label}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${label}`, detail ?? "");
}

assert(scoreInBand(5, 4, 6, 2) === 100, "banda: centro = 100");
assert(scoreInBand(7, 4, 6, 2) === 50, "banda: 7s con T=2 → 50");
assert(scoreInBand(10, 4, 6, 2) === 0, "banda: fuera total = 0");

const baseTake = (over: Partial<TakeAnalysis>): TakeAnalysis => ({
  takeId: "T1",
  lineId: "L1",
  sampleRate: 16000,
  durationMs: 5000,
  demoraEntradaMs: 200,
  silenciosInternosMs: [100],
  finParlamentoMs: 4200,
  segmentos: [{ id: "S1", inicioMs: 200, finMs: 4200 }],
  nivelMedianaDbfs: -25,
  fondoDbfs: -45,
  saturacionSevera: false,
  fraccionCercaMaximo: 0,
  incidencias: [],
  captureSettings: { autoGainControl: false },
  turnOpenedAtMs: 0,
  turnClosedAtMs: 5000,
  ...over,
});

{
  const rhythm = scoreRhythmLocal({
    takes: [baseTake({})],
    spokenByLineId: { L1: "uno dos tres cuatro cinco seis siete ocho nueve" },
  });
  assert(typeof rhythm.value === "number", `ritmo con valor (${rhythm.value})`);
  assert(
    rhythm.status === "ok" || rhythm.status === "muestra_parcial",
    `ritmo status ${rhythm.status}`,
  );
}

{
  const noRef = scoreProjectionLocal({ takes: [baseTake({})], reference: null });
  assert(noRef.value == null, "proyección sin referencia");
  assert(noRef.status === "sin_referencia_fiable", "status sin referencia");

  const withRef = scoreProjectionLocal({
    takes: [baseTake({ nivelMedianaDbfs: -25 })],
    reference: {
      nivelMedianaDbfs: -23,
      capturedAt: new Date().toISOString(),
      autoGainControl: false,
    },
  });
  assert(withRef.value === 100, `proyección -2 dB dentro de banda (${withRef.value})`);
}

if (failed) {
  console.error(`LOCAL SCORE TESTS FAILED: ${failed}`);
  process.exit(1);
}
console.log("LOCAL SCORE TESTS PASSED");
process.exit(0);
