import { createServerFn } from "@tanstack/react-start";
import { runInterpretationAdvice, type InterpretationTakeInput } from "@/lib/ai/run-interpretation";

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function parseTakes(data: unknown): InterpretationTakeInput[] {
  const row = data && typeof data === "object" ? (data as { takes?: unknown }).takes : null;
  if (!Array.isArray(row)) return [];
  const takes: InterpretationTakeInput[] = [];
  for (const item of row.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const take = item as Record<string, unknown>;
    const audioBase64 = text(take.audioBase64, 24_000_000);
    if (!audioBase64) continue;
    const duration =
      typeof take.durationSec === "number" ? take.durationSec : Number(take.durationSec);
    const segmentos = Array.isArray(take.segmentos)
      ? take.segmentos
          .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
          .slice(0, 40)
          .map((s) => ({
            id: text(s.id, 40),
            inicioMs: Number(s.inicioMs) || 0,
            finMs: Number(s.finMs) || 0,
            uncertain: Boolean(s.uncertain),
          }))
          .filter((s) => s.id)
      : undefined;
    const incidencias = Array.isArray(take.incidenciasCaptura)
      ? take.incidenciasCaptura
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 12)
      : undefined;
    const duracionMsRaw =
      typeof take.duracionMs === "number" ? take.duracionMs : Number(take.duracionMs);
    takes.push({
      lineId: text(take.lineId, 80),
      text: text(take.text, 800),
      cue: text(take.cue, 240),
      baseEmotion: text(take.baseEmotion, 80),
      spoken: text(take.spoken, 800),
      sceneContext: text(take.sceneContext, 160),
      durationSec: Number.isFinite(duration) ? duration : 0,
      mimeType: text(take.mimeType, 80) || "audio/webm",
      audioBase64,
      takeId: text(take.takeId, 80) || undefined,
      direccion: text(take.direccion, 240) || undefined,
      duracionMs: Number.isFinite(duracionMsRaw) ? duracionMsRaw : undefined,
      segmentos,
      incidenciasCaptura: incidencias,
    });
  }
  return takes;
}

export const requestInterpretationAdvice = createServerFn({ method: "POST" })
  .inputValidator((data: { takes: InterpretationTakeInput[] }) => ({ takes: parseTakes(data) }))
  .handler(async ({ data }) => runInterpretationAdvice(data.takes));
