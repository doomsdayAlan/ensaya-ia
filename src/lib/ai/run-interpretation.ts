import { classifyModelFailure, logAdvice } from "@/lib/ai/advice-origin";
import {
  geminiApiKey,
  interpretationMode,
  interpretationModel,
  interpretationTimeoutMs,
} from "@/lib/ai/env";
import {
  INTERPRETATION_DISCLAIMER,
  interpretationResult,
  parseInterpretationPayload,
  selectTakesForAnalysis,
  type InterpretationAdvice,
} from "@/lib/ai/interpretation";
import {
  aggregateRubricMetric,
  parseRubricPayload,
  RUBRIC_RESPONSE_SCHEMA,
  RUBRIC_SYSTEM,
  RUBRIC_VERSION,
  type RubricAggregate,
  type RubricPayload,
  type RubricTakeMeta,
} from "@/lib/ai/rubric-v2";

export type InterpretationTakeInput = {
  lineId: string;
  text: string;
  cue: string;
  baseEmotion: string;
  spoken: string;
  sceneContext?: string;
  durationSec: number;
  mimeType: string;
  audioBase64: string;
  /** Métricas v2 / rúbrica. */
  takeId?: string;
  direccion?: string;
  duracionMs?: number;
  segmentos?: Array<{ id: string; inicioMs: number; finMs: number; uncertain?: boolean }>;
  incidenciasCaptura?: string[];
};

export type InterpretationRubricScores = {
  clarity: RubricAggregate;
  expression: RubricAggregate;
  rubricVersion: typeof RUBRIC_VERSION;
  mode: "rubrica";
  lines: RubricPayload["lines"];
};

const SYSTEM_CONSEJOS = `Eres el módulo de consejos de interpretación de ENSAYA IA.
Respondes en español de México, en un tono breve y respetuoso.
Son consejos orientativos. No eres maestro ni evaluación profesional. No calificas la actuación ni das un porcentaje.
No inventes líneas que la persona no dijo. Si el audio no se entiende, dilo.
No menciones nombres de proveedores, APIs ni modelos.
Por cada línea con audio, compara lo que se oye con el texto, la acotación, la emoción esperada y el contexto.
Devuelve solo JSON:
disclaimer (una frase de que son consejos orientativos),
lines: lineId, detectedExpressions (máximo 3, name y score de 0 a 1), expectedEmotion,
alignment (cercano, parcial, lejano o sin_audio),
intonation, pauses, volume, rhythm, intention (una frase concreta cada una),
tips (1 o 2 oraciones que reúnan esas observaciones).`;

function mimeForAudio(mime: string) {
  const base = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    base === "audio/opus" ||
    base === "audio/webm" ||
    base === "audio/ogg" ||
    base === "audio/mp4" ||
    base === "audio/wav" ||
    base === "audio/x-wav"
  ) {
    return base === "audio/x-wav" ? "audio/wav" : base;
  }
  return "audio/webm";
}

function extractText(payload: unknown) {
  if (!payload || typeof payload !== "object") return "";
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || !candidates[0] || typeof candidates[0] !== "object") return "";
  const parts = (candidates[0] as { content?: { parts?: { text?: string }[] } }).content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((part) => part?.text ?? "").join("\n");
}

function withOrigin(
  advice: InterpretationAdvice | null,
  origin: { source: "gemini" | "template"; model: string | null; reason: string | null },
) {
  if (!advice) return null;
  return {
    ...advice,
    source: origin.source,
    model: origin.model,
    reason: origin.reason ?? advice.reason,
  };
}

function adviceFromRubric(payload: RubricPayload, notice: string | null): InterpretationAdvice {
  return {
    disclaimer: INTERPRETATION_DISCLAIMER,
    notice,
    source: "gemini",
    model: null,
    reason: null,
    lines: payload.lines.map((line) => ({
      lineId: line.lineId,
      detectedExpressions: [],
      expectedEmotion: "Según rúbrica 2.0.0",
      alignment: "parcial",
      tips: line.consejo ?? line.claridad.observacion ?? line.expresion.observacion,
      intonation: line.expresion.observacion || undefined,
      pauses: undefined,
      volume: undefined,
      rhythm: undefined,
      intention: line.expresion.motivo === "evaluada" ? line.expresion.observacion : undefined,
    })),
  };
}

function emptyRubricScores(attempted: number, motivo: string): InterpretationRubricScores {
  const base = {
    value: null as number | null,
    status: "sin_evaluar" as const,
    motivo,
    evaluated: 0,
    attempted,
    details: [],
  };
  return {
    clarity: { ...base },
    expression: { ...base },
    rubricVersion: RUBRIC_VERSION,
    mode: "rubrica",
    lines: [],
  };
}

export async function runInterpretationAdvice(takes: InterpretationTakeInput[]): Promise<{
  advice: InterpretationAdvice | null;
  rubricScores: InterpretationRubricScores | null;
  mode: "consejos" | "rubrica";
}> {
  const started = Date.now();
  const model = interpretationModel();
  const apiKey = geminiApiKey();
  const mode = interpretationMode();
  const sized = takes.map((take) => ({
    ...take,
    byteLength: Math.floor((take.audioBase64.length * 3) / 4),
  }));
  const selection = selectTakesForAnalysis(sized);
  const durationSec = selection.kept.reduce((sum, take) => sum + take.durationSec, 0);
  const finish = (
    advice: InterpretationAdvice | null,
    origin: { source: "gemini" | "template"; model: string | null; reason: string | null },
    rubricScores: InterpretationRubricScores | null = null,
  ) => {
    logAdvice({
      route: "interpretacion",
      model,
      hasKey: Boolean(apiKey),
      takes: selection.kept.length,
      durationSec,
      latencyMs: Date.now() - started,
      result: origin.source === "gemini" ? "gemini" : "fallback",
      reason: origin.reason,
    });
    return { advice: withOrigin(advice, origin), rubricScores, mode };
  };

  if (!apiKey) {
    const reason = "no hay clave en el servidor";
    return finish(
      interpretationResult(null, reason),
      { source: "template", model, reason },
      mode === "rubrica" ? emptyRubricScores(selection.kept.length, reason) : null,
    );
  }

  if (selection.kept.length === 0) {
    const reason = selection.dropReason ?? "no hubo tomas de audio válidas";
    return finish(
      interpretationResult(null, reason),
      { source: "template", model, reason },
      mode === "rubrica" ? emptyRubricScores(0, reason) : null,
    );
  }

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  const expectedRubric = new Map<string, RubricTakeMeta>();
  let skippedNoAnalysis = 0;

  for (const take of selection.kept) {
    if (mode === "rubrica") {
      const takeId = take.takeId?.trim() || `take-${take.lineId}`;
      const segmentos = take.segmentos && take.segmentos.length > 0 ? take.segmentos : null;
      if (!segmentos) {
        // Sin análisis de audio: no inventar S1; queda fuera de la muestra remota.
        skippedNoAnalysis += 1;
        continue;
      }
      const duracionMs =
        typeof take.duracionMs === "number" && Number.isFinite(take.duracionMs)
          ? Math.round(take.duracionMs)
          : Math.round(take.durationSec * 1000);
      const metadatos = {
        lineId: take.lineId,
        takeId,
        direccion:
          take.direccion?.trim() ||
          take.cue?.trim() ||
          take.baseEmotion?.trim() ||
          "Sin indicación interpretable",
        duracionMs,
        segmentos: segmentos.map((s) => ({
          id: s.id,
          inicioMs: s.inicioMs,
          finMs: s.finMs,
        })),
        incidenciasCaptura: take.incidenciasCaptura ?? [],
      };
      expectedRubric.set(`${take.lineId}::${takeId}`, {
        lineId: take.lineId,
        takeId,
        segmentIds: segmentos.map((s) => s.id),
      });
      parts.push({ text: JSON.stringify(metadatos) });
      parts.push({
        inlineData: {
          mimeType: mimeForAudio(take.mimeType),
          data: take.audioBase64,
        },
      });
      continue;
    }
    parts.push({
      text: [
        `lineId: ${take.lineId}`,
        `Texto esperado: ${take.text}`,
        `Acotación: ${take.cue || "ninguna"}`,
        `Emoción esperada: ${take.baseEmotion || "sin indicación"}`,
        `Contexto de la escena: ${take.sceneContext || "sin contexto"}`,
        `Transcripción de lo dicho: ${take.spoken || "sin transcripción"}`,
      ].join("\n"),
    });
    parts.push({
      inlineData: {
        mimeType: mimeForAudio(take.mimeType),
        data: take.audioBase64,
      },
    });
  }

  if (mode === "rubrica" && expectedRubric.size === 0) {
    const reason =
      skippedNoAnalysis > 0
        ? "sin análisis de audio en las tomas"
        : "no hubo tomas de audio válidas";
    return finish(
      interpretationResult(null, reason),
      { source: "template", model, reason },
      emptyRubricScores(selection.kept.length, reason),
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), interpretationTimeoutMs());
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(interpretationModel())}:generateContent`;
    const generationConfig =
      mode === "rubrica"
        ? {
            temperature: 0.2,
            maxOutputTokens: 4096,
            responseMimeType: "application/json",
            responseJsonSchema: RUBRIC_RESPONSE_SCHEMA,
          }
        : {
            temperature: 0.4,
            maxOutputTokens: 4096,
            responseMimeType: "application/json",
          };
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: mode === "rubrica" ? RUBRIC_SYSTEM : SYSTEM_CONSEJOS }],
        },
        contents: [{ role: "user", parts }],
        generationConfig,
      }),
    });
    if (!response.ok) {
      const reason = classifyModelFailure(new Error(`El modelo respondió ${response.status}`));
      return finish(
        interpretationResult(null, reason),
        { source: "template", model, reason },
        mode === "rubrica" ? emptyRubricScores(selection.kept.length, reason) : null,
      );
    }
    const text = extractText(await response.json());
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) {
      const reason = "respuesta inválida del modelo";
      return finish(
        interpretationResult(null, reason),
        { source: "template", model, reason },
        mode === "rubrica" ? emptyRubricScores(selection.kept.length, reason) : null,
      );
    }
    let json: unknown;
    try {
      json = JSON.parse(text.slice(start, end + 1)) as unknown;
    } catch {
      const reason = "respuesta inválida del modelo";
      return finish(
        interpretationResult(null, reason),
        { source: "template", model, reason },
        mode === "rubrica" ? emptyRubricScores(selection.kept.length, reason) : null,
      );
    }

    if (mode === "rubrica") {
      const rubric = parseRubricPayload(json, expectedRubric);
      if (!rubric) {
        const reason = "respuesta inválida del modelo";
        return finish(
          interpretationResult(null, reason),
          { source: "template", model, reason },
          emptyRubricScores(selection.kept.length, reason),
        );
      }
      const attempted = selection.kept.length;
      const clarity = aggregateRubricMetric(rubric.lines, "claridad", attempted);
      const expression = aggregateRubricMetric(rubric.lines, "expresion", attempted);
      const notice =
        skippedNoAnalysis > 0
          ? [
              selection.notice,
              `${skippedNoAnalysis} toma(s) sin análisis de audio quedaron sin evaluar.`,
            ]
              .filter(Boolean)
              .join(" ")
          : selection.notice;
      const advice = interpretationResult(adviceFromRubric(rubric, notice), notice);
      if (advice && !advice.disclaimer) advice.disclaimer = INTERPRETATION_DISCLAIMER;
      return finish(
        advice,
        { source: "gemini", model, reason: null },
        {
          clarity,
          expression,
          rubricVersion: RUBRIC_VERSION,
          mode: "rubrica",
          lines: rubric.lines,
        },
      );
    }

    let parsed: InterpretationAdvice | null = null;
    try {
      parsed = parseInterpretationPayload(json, new Set(selection.kept.map((take) => take.lineId)));
    } catch {
      parsed = null;
    }
    if (!parsed) {
      const reason = "respuesta inválida del modelo";
      return finish(interpretationResult(null, reason), { source: "template", model, reason });
    }
    const advice = interpretationResult(parsed, selection.notice);
    if (advice && !advice.disclaimer) advice.disclaimer = INTERPRETATION_DISCLAIMER;
    return finish(advice, { source: "gemini", model, reason: null });
  } catch (error) {
    const reason = classifyModelFailure(error);
    return finish(
      interpretationResult(null, reason),
      { source: "template", model, reason },
      mode === "rubrica" ? emptyRubricScores(selection.kept.length, reason) : null,
    );
  } finally {
    clearTimeout(timer);
  }
}
