/**
 * Regresión fija de scoreRehearsal (métricas v1).
 * No modificar scoreRehearsal: si un valor cambia, detener la fase.
 */
import { scoreRehearsal, type RehearsalScore } from "./rehearsal-match.ts";

let failed = 0;

function assert(ok: boolean, label: string, detail?: unknown) {
  if (ok) {
    console.log(`OK ${label}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${label}`, detail ?? "");
}

function assertScore(label: string, actual: RehearsalScore, expected: RehearsalScore) {
  const keys: (keyof RehearsalScore)[] = [
    "memorization",
    "clarity",
    "expression",
    "rhythm",
    "projection",
    "score",
  ];
  for (const key of keys) {
    assert(
      actual[key] === expected[key],
      `${label}.${key}=${actual[key]} (esperado ${expected[key]})`,
      actual,
    );
  }
}

// Líneas exactas / altas: tres aciertos perfectos.
assertScore(
  "exactas",
  scoreRehearsal({
    userLineScores: [1, 1, 1],
    skipped: 0,
    repeated: 0,
    userLinesCompleted: 3,
    userLinesTotal: 3,
  }),
  {
    memorization: 100,
    clarity: 100,
    expression: 100,
    rhythm: 100,
    projection: 100,
    score: 100,
  },
);

// Variaciones: scores parciales + una omisión registrada.
assertScore(
  "variaciones",
  scoreRehearsal({
    userLineScores: [0.8, 0.9],
    skipped: 1,
    repeated: 0,
    userLinesCompleted: 2,
    userLinesTotal: 2,
  }),
  {
    memorization: 85,
    clarity: 85,
    expression: 100,
    rhythm: 96,
    projection: 93,
    score: 92,
  },
);

// Omitidas: no se completó ninguna línea, tres saltos.
assertScore(
  "omitidas",
  scoreRehearsal({
    userLineScores: [],
    skipped: 3,
    repeated: 0,
    userLinesCompleted: 0,
    userLinesTotal: 3,
  }),
  {
    memorization: 0,
    clarity: 0,
    expression: 35,
    rhythm: 64,
    projection: 0,
    score: 20,
  },
);

// No alcanzadas: 4 de 25; las 21 restantes aportan cero a memorización.
assertScore(
  "no_alcanzadas",
  scoreRehearsal({
    userLineScores: [1, 1, 1, 1],
    skipped: 0,
    repeated: 0,
    userLinesCompleted: 4,
    userLinesTotal: 25,
  }),
  {
    memorization: 16,
    clarity: 16,
    expression: 45,
    rhythm: 0,
    projection: 16,
    score: 19,
  },
);

// Repeticiones: castigo en ritmo y expresión.
assertScore(
  "repeticiones",
  scoreRehearsal({
    userLineScores: [0.7, 0.7],
    skipped: 0,
    repeated: 2,
    userLinesCompleted: 2,
    userLinesTotal: 2,
  }),
  {
    memorization: 70,
    clarity: 70,
    expression: 65,
    rhythm: 90,
    projection: 85,
    score: 76,
  },
);

if (failed) {
  console.error(`MEMORIZATION REGRESSION FAILED: ${failed}`);
  process.exit(1);
}

console.log("MEMORIZATION REGRESSION PASSED");
process.exit(0);
