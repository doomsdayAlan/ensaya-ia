import type { AnalyzedTake, TakeAnalysis } from "./types.ts";

type RegistryEntry = {
  analysis: TakeAnalysis;
  wavBlob: Blob;
  sourceBlob: Blob | null;
  lineId: string;
  sessionId: string | null;
  participantName: string | null;
};

const byTakeId = new Map<string, RegistryEntry>();
/** Última toma por línea en la sesión actual. */
const latestByLine = new Map<string, string>();

export function registerAnalyzedTake(input: {
  analyzed: AnalyzedTake;
  sourceBlob?: Blob | null;
  sessionId?: string | null;
  participantName?: string | null;
}) {
  const { analyzed, sourceBlob = null, sessionId = null, participantName = null } = input;
  byTakeId.set(analyzed.analysis.takeId, {
    analysis: analyzed.analysis,
    wavBlob: analyzed.wavBlob,
    sourceBlob,
    lineId: analyzed.analysis.lineId,
    sessionId,
    participantName,
  });
  latestByLine.set(analyzed.analysis.lineId, analyzed.analysis.takeId);
}

export function getTakeAnalysis(takeId: string): TakeAnalysis | null {
  return byTakeId.get(takeId)?.analysis ?? null;
}

export function getTakeWav(takeId: string): Blob | null {
  return byTakeId.get(takeId)?.wavBlob ?? null;
}

export function getLatestTakeIdForLine(lineId: string): string | null {
  return latestByLine.get(lineId) ?? null;
}

export function listSessionTakeAnalyses(sessionId?: string | null): TakeAnalysis[] {
  const rows: TakeAnalysis[] = [];
  for (const entry of byTakeId.values()) {
    if (sessionId && entry.sessionId && entry.sessionId !== sessionId) continue;
    rows.push(entry.analysis);
  }
  return rows;
}

/** Tomas de la sesión filtradas por participante (ensayo presencial). */
export function listSessionTakeAnalysesForParticipant(
  participantName: string,
  sessionId?: string | null,
): TakeAnalysis[] {
  const key = participantName.trim().toLocaleLowerCase("es");
  const rows: TakeAnalysis[] = [];
  for (const entry of byTakeId.values()) {
    if (sessionId && entry.sessionId && entry.sessionId !== sessionId) continue;
    const name = (entry.participantName ?? "").trim().toLocaleLowerCase("es");
    if (name !== key) continue;
    rows.push(entry.analysis);
  }
  return rows;
}

export function clearTakeRegistry() {
  byTakeId.clear();
  latestByLine.clear();
}
