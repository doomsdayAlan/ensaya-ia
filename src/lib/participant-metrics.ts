/**
 * Métricas por participante en ensayo presencial (2+ humanos).
 * No modifica scoreRehearsal ni scoreRhythmLocal / scoreProjectionLocal.
 */

import { resolveMemorizationMetric } from "@/lib/metrics-display";
import { scoreRhythmLocal } from "@/lib/audio/score-local";
import type { TakeAnalysis } from "@/lib/audio/types";
import { scoreRehearsal } from "@/lib/rehearsal-match";
import type { RehearsalLineNote, LocalRehearsalReport } from "@/lib/rehearsal-runtime";
import type { SessionCastMember } from "@/lib/session-cast";

export type MetricsV2 = NonNullable<LocalRehearsalReport["metricsV2"]>;

export type ParticipantReport = {
  participantName: string;
  characterNames: string[];
  characterIds: string[];
  memorization: number;
  clarity: number;
  expression: number;
  rhythm: number;
  /** En ensayo en grupo no se califica; se deja 0 con metricsV2.projection sin valor. */
  projection: number;
  score: number;
  skippedLines: number;
  repeatedLines: number;
  metricsV2: MetricsV2;
  lineNotes: RehearsalLineNote[];
  feedback?: string;
  feedbackSource?: string;
  feedbackModel?: string | null;
  feedbackReason?: string | null;
  interpretation?: LocalRehearsalReport["interpretation"];
};

export function charactersForParticipant(
  sessionCast: SessionCastMember[] | null | undefined,
  participantName: string,
  characters: Array<{ id: string; name: string }>,
) {
  const key = participantName.trim().toLocaleLowerCase("es");
  const ids = (sessionCast ?? [])
    .filter(
      (item) =>
        (item.participantName ?? item.actorType ?? "").trim().toLocaleLowerCase("es") === key,
    )
    .map((item) => item.characterId);
  const names = ids
    .map((id) => characters.find((c) => c.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  return { characterIds: ids, characterNames: names };
}

export function notesForParticipant(notes: RehearsalLineNote[], participantName: string) {
  const key = participantName.trim().toLocaleLowerCase("es");
  return notes.filter(
    (note) => (note.participantName ?? "").trim().toLocaleLowerCase("es") === key,
  );
}

/**
 * Notas del usuario/humano (tienen participantName).
 * Las de la voz IA se guardan con participantName null y no se muestran en el reporte puntuado.
 */
export function humanParticipantNotes(notes: RehearsalLineNote[] | null | undefined) {
  return (notes ?? []).filter((note) => Boolean(note.participantName?.trim()));
}

/** Desglose para UI/PDF: en lectura se deja la escena; en ensayo puntuado se oculta la voz IA. */
export function notesForScoredReport(
  notes: RehearsalLineNote[] | null | undefined,
  mode?: string | null,
) {
  if ((mode ?? "").toLowerCase() === "lectura") return notes ?? [];
  return humanParticipantNotes(notes);
}

export function acceptedScoresFromNotes(notes: RehearsalLineNote[]) {
  return notes
    .filter(
      (note) => !note.failed && !note.skipped && !note.unreached && typeof note.score === "number",
    )
    .map((note) => note.score as number);
}

export function skippedCountFromNotes(notes: RehearsalLineNote[]) {
  return notes.filter((note) => note.skipped || note.unreached).length;
}

/** Finales STT atribuibles a un participante (notas con texto dicho). */
export function spokenTranscriptCountFromNotes(notes: RehearsalLineNote[]) {
  return notes.filter((note) => Boolean(note.spoken?.trim())).length;
}

/** Proyección fija para ensayo presencial en grupo (no se llama a scoreProjectionLocal). */
export function groupProjectionMetric(): MetricsV2["projection"] {
  return {
    value: null,
    status: "sin_referencia_fiable",
    motivo: "ensayo en grupo",
    details: [],
  };
}

export function recomputeScoreWithoutProjection(input: {
  memorization: number | null;
  clarity: number | null;
  expression: number | null;
  rhythm: number | null;
  isLectura?: boolean;
  clarityMetric?: MetricsV2["clarity"];
  expressionMetric?: MetricsV2["expression"];
}) {
  const vals: number[] = [];
  if (typeof input.memorization === "number") vals.push(input.memorization);
  if (input.clarityMetric) {
    if (typeof input.clarityMetric.value === "number") vals.push(input.clarityMetric.value);
  } else if (!input.isLectura && typeof input.clarity === "number") {
    vals.push(input.clarity);
  }
  if (input.expressionMetric) {
    if (typeof input.expressionMetric.value === "number") vals.push(input.expressionMetric.value);
  } else if (!input.isLectura && typeof input.expression === "number") {
    vals.push(input.expression);
  }
  if (typeof input.rhythm === "number") vals.push(input.rhythm);
  return vals.length ? Math.round(vals.reduce((sum, n) => sum + n, 0) / vals.length) : 0;
}

export function scoreParticipantLocal(input: {
  participantName: string;
  characterIds: string[];
  characterNames: string[];
  lineNotes: RehearsalLineNote[];
  linesTotal: number;
  repeated: number;
  takes: TakeAnalysis[];
  spokenByLineId: Record<string, string | null | undefined>;
  cueByLineId: Record<string, string | null | undefined>;
  isLectura: boolean;
  analysisWaitTimedOut: boolean;
  finalTranscriptCount: number;
  sttError: string | null;
  finishReason: "done" | "manual";
}): ParticipantReport {
  const notes = notesForParticipant(input.lineNotes, input.participantName);
  const accepted = acceptedScoresFromNotes(notes);
  const skipped = skippedCountFromNotes(notes);
  const planned = Math.max(1, input.linesTotal);
  const completed = accepted.length;

  const scored = input.isLectura
    ? {
        memorization: 0,
        clarity: 0,
        expression: 0,
        rhythm: 0,
        projection: 0,
        score: 0,
      }
    : scoreRehearsal({
        userLineScores: accepted,
        skipped,
        repeated: input.repeated,
        userLinesCompleted: completed,
        userLinesTotal: planned,
      });

  const { clarity, expression, memorization } = scored;
  let { rhythm } = scored;

  let rhythmV2 = input.isLectura
    ? {
        value: null,
        status: "sin_audio" as const,
        motivo: "modo lectura",
        details: [] as Array<Record<string, unknown>>,
      }
    : scoreRhythmLocal({
        takes: input.takes,
        spokenByLineId: input.spokenByLineId,
        cueByLineId: input.cueByLineId,
      });

  const projectionV2 = input.isLectura
    ? {
        value: null,
        status: "sin_audio" as const,
        motivo: "modo lectura",
        details: [] as Array<Record<string, unknown>>,
      }
    : groupProjectionMetric();

  if (input.analysisWaitTimedOut && !input.isLectura) {
    if (input.takes.length === 0) {
      rhythmV2 = {
        value: null,
        status: "sin_evaluar",
        motivo: "análisis de audio incompleto",
        details: rhythmV2.details,
      };
    } else {
      rhythmV2 = {
        ...rhythmV2,
        status: typeof rhythmV2.value === "number" ? "muestra_parcial" : "sin_evaluar",
        motivo: "análisis de audio incompleto",
      };
    }
  }

  if (typeof rhythmV2.value === "number") rhythm = rhythmV2.value;

  const hasSpokenNote = notes.some((note) => Boolean(note.spoken?.trim()));
  const memorizationV2 = resolveMemorizationMetric({
    isLectura: input.isLectura,
    acceptedCount: accepted.length,
    finalTranscriptCount: input.finalTranscriptCount,
    sttError: input.sttError,
    hasSpokenNote,
    memorization,
    skipped,
    finishReason: input.finishReason,
  });

  let metricsV2: MetricsV2 = {
    rhythm: { ...rhythmV2, planned },
    projection: { ...projectionV2, planned },
    memorization: memorizationV2,
    coveragePartial:
      input.analysisWaitTimedOut && input.takes.length > 0
        ? true
        : rhythmV2.status === "muestra_parcial",
    rubricVersion: null,
    interpretationMode: "rubrica",
  };

  if (memorizationV2.status === "sin_transcripcion") {
    metricsV2 = {
      ...metricsV2,
      clarity: {
        value: null,
        status: "sin_evaluar",
        motivo: memorizationV2.motivo ?? "sin transcripción",
        evaluated: 0,
        attempted: planned,
        source: "local",
      },
      expression: {
        value: null,
        status: "sin_evaluar",
        motivo: memorizationV2.motivo ?? "sin transcripción",
        evaluated: 0,
        attempted: planned,
        source: "local",
      },
    };
  }

  const score = recomputeScoreWithoutProjection({
    memorization: typeof memorizationV2.value === "number" ? memorizationV2.value : memorization,
    clarity,
    expression,
    rhythm: typeof rhythmV2.value === "number" ? rhythmV2.value : null,
    isLectura: input.isLectura,
    clarityMetric: metricsV2.clarity,
    expressionMetric: metricsV2.expression,
  });

  return {
    participantName: input.participantName,
    characterNames: input.characterNames,
    characterIds: input.characterIds,
    memorization: typeof memorizationV2.value === "number" ? memorizationV2.value : memorization,
    clarity,
    expression,
    rhythm: typeof rhythmV2.value === "number" ? rhythmV2.value : rhythm,
    projection: 0,
    score,
    skippedLines: skipped,
    repeatedLines: input.repeated,
    metricsV2,
    lineNotes: notes,
  };
}

export function averageParticipantScores(participants: ParticipantReport[]) {
  if (!participants.length) {
    return { memorization: 0, clarity: 0, expression: 0, rhythm: 0, projection: 0, score: 0 };
  }
  const avg = (pick: (p: ParticipantReport) => number) =>
    Math.round(participants.reduce((sum, p) => sum + pick(p), 0) / participants.length);
  return {
    memorization: avg((p) => p.memorization),
    clarity: avg((p) => p.clarity),
    expression: avg((p) => p.expression),
    rhythm: avg((p) => p.rhythm),
    projection: 0,
    score: avg((p) => p.score),
  };
}
