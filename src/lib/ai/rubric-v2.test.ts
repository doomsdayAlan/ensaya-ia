import assert from "node:assert/strict";
import {
  aggregateRubricMetric,
  parseRubricPayload,
  RUBRIC_VERSION,
  type RubricTakeMeta,
} from "./rubric-v2.ts";

function expect(condition: unknown, label: string) {
  assert.ok(condition, label);
  console.log(`OK ${label}`);
}

const expected = new Map<string, RubricTakeMeta>([
  [
    "L07::T07-2",
    {
      lineId: "L07",
      takeId: "T07-2",
      segmentIds: ["S1", "S2"],
    },
  ],
]);

const valid = parseRubricPayload(
  {
    rubricVersion: RUBRIC_VERSION,
    lines: [
      {
        lineId: "L07",
        takeId: "T07-2",
        claridad: {
          nivel: 3,
          motivo: "evaluada",
          segmentId: "S2",
          observacion: "El cierre se pierde ligeramente.",
        },
        expresion: {
          nivel: 4,
          motivo: "evaluada",
          segmentId: "S1",
          observacion: "La entrada suave sostiene la intención.",
        },
        consejo: "Termina de articular la última palabra.",
      },
    ],
  },
  expected,
);

expect(valid?.lines.length === 1, "parsea rúbrica válida");
expect(valid?.lines[0]?.claridad.nivel === 3, "claridad nivel 3");
expect(valid?.lines[0]?.expresion.nivel === 4, "expresión nivel 4");

const unknownLine = parseRubricPayload(
  {
    rubricVersion: RUBRIC_VERSION,
    lines: [
      {
        lineId: "LX",
        takeId: "TX",
        claridad: { nivel: 2, motivo: "evaluada", segmentId: "S1", observacion: "ok" },
        expresion: { nivel: 2, motivo: "evaluada", segmentId: "S1", observacion: "ok" },
        consejo: null,
      },
    ],
  },
  expected,
);
expect(unknownLine === null, "descarta lineId desconocido");

const badSegment = parseRubricPayload(
  {
    rubricVersion: RUBRIC_VERSION,
    lines: [
      {
        lineId: "L07",
        takeId: "T07-2",
        claridad: { nivel: 2, motivo: "evaluada", segmentId: "SX", observacion: "ok" },
        expresion: { nivel: null, motivo: "sin_voz", segmentId: null, observacion: "silencio" },
        consejo: null,
      },
    ],
  },
  expected,
);
expect(badSegment === null, "rechaza segmentId inexistente en evaluada");

const abstain = parseRubricPayload(
  {
    rubricVersion: RUBRIC_VERSION,
    lines: [
      {
        lineId: "L07",
        takeId: "T07-2",
        claridad: {
          nivel: null,
          motivo: "audio_degradado",
          segmentId: null,
          observacion: "saturación",
        },
        expresion: {
          nivel: null,
          motivo: "sin_direccion",
          segmentId: null,
          observacion: "sin acotación",
        },
        consejo: null,
      },
    ],
  },
  expected,
);
expect(abstain?.lines[0]?.claridad.nivel === null, "abstención técnica válida");
expect(abstain?.lines[0]?.expresion.motivo === "sin_direccion", "sin_direccion en expresión");

const agg = aggregateRubricMetric(valid!.lines, "claridad", 2);
expect(agg.value === 75, `claridad 75 (obtuvo ${agg.value})`);
expect(agg.status === "muestra_parcial", "cobertura parcial");
expect(agg.evaluated === 1, "1 línea evaluada");

const full = aggregateRubricMetric(valid!.lines, "expresion", 1);
expect(full.value === 100, `expresión 100 (obtuvo ${full.value})`);
expect(full.status === "ok", "cobertura completa");

console.log("RUBRIC V2 TESTS PASSED");
