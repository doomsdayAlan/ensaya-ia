/** Recorte del historial local. No guarda audio. */

export type HistoryLineNote = {
  lineId: string;
  order: number;
  characterName: string;
  text: string;
  skipped: boolean;
  score: number | null;
  spoken?: string | null;
  attempt?: number | null;
  failed?: boolean;
  unreached?: boolean;
  participantName?: string | null;
};

export type HistoryInterpretation = {
  disclaimer: string;
  notice: string | null;
  source?: string | null;
  model?: string | null;
  reason?: string | null;
  lines: Array<{
    lineId: string;
    detectedExpressions: Array<{ name: string; score: number }>;
    expectedEmotion: string;
    alignment: string;
    tips: string;
    intonation?: string;
    pauses?: string;
    volume?: string;
    rhythm?: string;
    intention?: string;
  }>;
};

const HISTORY_JSON_BUDGET = 180_000;

export function compactHistoryDetail(report: {
  lineNotes?: HistoryLineNote[];
  interpretation?: HistoryInterpretation | null;
  participants?: Array<Record<string, unknown>> | null;
  sessionCast?: Array<Record<string, unknown>> | null;
  metricsV2?: Record<string, unknown> | null;
}) {
  const lineNotes = (report.lineNotes ?? []).slice(0, 80).map((note) => trimNote(note, 500));
  let interpretation = trimInterpretation(report.interpretation ?? null, 400);
  const participants = compactParticipants(report.participants ?? null, 400);
  const sessionCast = (report.sessionCast ?? null)?.slice(0, 40) ?? null;
  const metricsV2 = report.metricsV2 ?? null;
  let packed = JSON.stringify({ lineNotes, interpretation, participants, sessionCast, metricsV2 });
  if (packed.length > HISTORY_JSON_BUDGET) {
    interpretation = trimInterpretation(interpretation, 120);
    packed = JSON.stringify({
      lineNotes: lineNotes.map((note) => trimNote(note, 180)),
      interpretation,
      participants: compactParticipants(participants, 120),
      sessionCast,
      metricsV2,
    });
  }
  return JSON.parse(packed) as {
    lineNotes: HistoryLineNote[];
    interpretation: HistoryInterpretation | null;
    participants: Array<Record<string, unknown>> | null;
    sessionCast: Array<Record<string, unknown>> | null;
    metricsV2: Record<string, unknown> | null;
  };
}

function compactParticipants(
  rows: Array<Record<string, unknown>> | null,
  tipMax: number,
): Array<Record<string, unknown>> | null {
  if (!rows?.length) return null;
  return rows.slice(0, 12).map((row) => {
    const notes = Array.isArray(row.lineNotes)
      ? (row.lineNotes as HistoryLineNote[]).slice(0, 40).map((note) => trimNote(note, tipMax))
      : [];
    const interpretation = trimInterpretation(
      (row.interpretation as HistoryInterpretation | null | undefined) ?? null,
      tipMax,
    );
    return {
      ...row,
      lineNotes: notes,
      interpretation,
      feedback:
        typeof row.feedback === "string" ? row.feedback.slice(0, 800) : (row.feedback ?? undefined),
    };
  });
}

function trimNote(note: HistoryLineNote, max: number): HistoryLineNote {
  return {
    ...note,
    text: note.text.slice(0, max),
    spoken: note.spoken ? note.spoken.slice(0, max) : note.spoken,
    characterName: note.characterName.slice(0, 80),
  };
}

function trimInterpretation(block: HistoryInterpretation | null, tipMax: number) {
  if (!block) return null;
  return {
    disclaimer: block.disclaimer.slice(0, 240),
    notice: block.notice ? block.notice.slice(0, 240) : null,
    lines: block.lines.slice(0, 40).map((line) => ({
      ...line,
      expectedEmotion: line.expectedEmotion.slice(0, 80),
      tips: line.tips.slice(0, tipMax),
      detectedExpressions: line.detectedExpressions.slice(0, 3),
    })),
    source: block.source ?? null,
    model: block.model ?? null,
    reason: block.reason ?? null,
  };
}
