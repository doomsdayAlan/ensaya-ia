import {
  hasPauseDirection,
  scoreInBand,
  scoreProjectionLocal,
  scoreRhythmLocal,
} from "./score-local.ts";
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

assert(hasPauseDirection("(Pausa.)"), "detecta pausa");
assert(hasPauseDirection("Suspira y mira."), "detecta suspira");
assert(!hasPauseDirection("Con firmeza."), "sin acotación de pausa");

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
  // 9 palabras en ~4 s → ~135 ppm (dentro de 90–170) → 100
  const rhythm = scoreRhythmLocal({
    takes: [baseTake({})],
    spokenByLineId: { L1: "uno dos tres cuatro cinco seis siete ocho nueve" },
  });
  assert(rhythm.value === 100, `ritmo 9 palabras ~4s = 100 (obtuvo ${rhythm.value})`);
  assert(rhythm.status === "ok", `ritmo status ${rhythm.status}`);
}

{
  // Línea corta (2 palabras) en 1,5 s → dentro de 0,4–3 s
  const short = scoreRhythmLocal({
    takes: [
      baseTake({
        demoraEntradaMs: 100,
        finParlamentoMs: 1600,
        segmentos: [{ id: "S1", inicioMs: 100, finMs: 1600 }],
        silenciosInternosMs: [],
      }),
    ],
    spokenByLineId: { L1: "hola hijo" },
  });
  assert(short.value === 100, `corta 2 palabras 1.5s = 100 (obtuvo ${short.value})`);
  assert(
    short.details[0]?.pauta === "corta_0.4_3s",
    `pauta corta (${String(short.details[0]?.pauta)})`,
  );
}

{
  // Sin acotación: silencio largo baja la nota (duración total larga).
  const withGap = scoreRhythmLocal({
    takes: [
      baseTake({
        demoraEntradaMs: 0,
        finParlamentoMs: 12_000,
        silenciosInternosMs: [8_000],
        segmentos: [
          { id: "S1", inicioMs: 0, finMs: 2_000 },
          { id: "S2", inicioMs: 10_000, finMs: 12_000 },
        ],
      }),
    ],
    spokenByLineId: { L1: "uno dos tres cuatro" },
    cueByLineId: { L1: "Con calma." },
  });
  assert(
    typeof withGap.value === "number" && withGap.value < 100,
    `sin pausa acotada castiga silencio (${withGap.value})`,
  );
}

{
  // Con acotación de pausa: se mide solo tiempo con voz (~4 s para 4 palabras ≈ 60 ppm… wait)
  // 4 palabras, voz = 4000 ms → 60 ppm which is BELOW 90. So still punished?
  // Voice time 2000+2000=4000ms for 4 words → ppm = 60*4/4 = 60, outside 90-170.
  // L = 4/170*60000 ≈ 1412, U = 4/90*60000 ≈ 2667. measured voz=4000 > U → score < 100.
  // Need voz within band: for 4 words, U≈2667. Use voz = 2000 ms.
  const withPause = scoreRhythmLocal({
    takes: [
      baseTake({
        demoraEntradaMs: 0,
        finParlamentoMs: 12_000,
        silenciosInternosMs: [10_000],
        segmentos: [
          { id: "S1", inicioMs: 0, finMs: 1_000 },
          { id: "S2", inicioMs: 11_000, finMs: 12_000 },
        ],
      }),
    ],
    spokenByLineId: { L1: "uno dos tres cuatro" },
    cueByLineId: { L1: "(Pausa larga.)" },
  });
  // voz = 2000 ms; L≈1412 U≈2667 → 100
  assert(withPause.value === 100, `acotación pausa no castiga silencios (${withPause.value})`);
  assert(withPause.details[0]?.pauseCue === true, "marca pauseCue");
}

{
  // Solo entran las tomas pasadas (líneas del actor). Otras no están en `takes`.
  const onlyActor = scoreRhythmLocal({
    takes: [baseTake({ lineId: "actor-1", takeId: "Ta" })],
    spokenByLineId: {
      "actor-1": "uno dos tres cuatro cinco seis siete ocho nueve",
      "otro-personaje": "esto no debe puntuar",
    },
  });
  assert(onlyActor.details.length === 1, "solo 1 detalle = solo tomas del actor");
  assert(onlyActor.details[0]?.lineId === "actor-1", "detalle es la línea del actor");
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
