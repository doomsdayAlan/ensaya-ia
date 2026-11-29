import {
  DEMO_JULIETA_ID,
  DEMO_ROMEO_ID,
  DEMO_SCENE_ID,
  DEMO_SCRIPT_ID,
  getDemoScriptSetup,
} from "@/lib/demo-script";
import { canUseBrowserStorage, readJson, removeKey, withTimeout, writeJson } from "@/lib/browser";
import { getLocalAuthUser } from "@/lib/local-auth";
import { getLocalScriptSetup } from "@/lib/local-library";
import { LEGACY_STORAGE } from "@/lib/legacy-migration";
import { consolidateScriptLines } from "@/lib/consolidate-script-lines";
import { compactHistoryDetail } from "@/lib/history-detail";
import type { SessionCastMember } from "@/lib/session-cast";
import type { ParticipantReport } from "@/lib/participant-metrics";
export type { ParticipantReport } from "@/lib/participant-metrics";
import {
  getScriptSetup,
  getScripts,
  type CharacterRecord,
  type RehearsalSummary,
  type SceneRecord,
  type ScriptRecord,
  type ScriptSetup,
} from "@/lib/rehearsal-data";

export { consolidateScriptLines };

const ACTIVE_KEY = "ensaya-ia-active-rehearsal";
const REPORT_KEY = "ensaya-ia-last-report";
const HISTORY_KEY = "ensaya-ia-rehearsal-history";
const HISTORY_LIMIT = 20;

export type ActiveRehearsal = {
  scriptId: string;
  sceneId: string;
  selectedCharacterId: string;
  mode: string;
  aiDifficulty: number;
  suggestEmotions: boolean;
  allowImprov: boolean;
  feedbackEnabled: boolean;
  supabaseSessionId: string | null;
  startedAt: string;
  source: "supabase" | "demo";
  /** Presente en modo grupo: id del grupo local asociado al libreto. */
  grupoId?: string | null;
  /**
   * Grupo a distancia explícito (entrada desde Grupos con remoto=1).
   * Activa tomas del grupo, indicador y «Reproducir última toma».
   */
  remoto?: boolean;
  /** Si true, todas las lineas TTS usan preferred_voice del perfil. */
  useProfileVoiceForAll?: boolean;
  /** Reparto humano de esta sesión. No se lee del libreto. */
  sessionCast?: SessionCastMember[] | null;
};

export type RehearsalLineNote = {
  lineId: string;
  order: number;
  characterName: string;
  text: string;
  skipped: boolean;
  score: number | null;
  /** Texto dicho en un intento que no se aceptó. */
  spoken?: string | null;
  /** Número de intento fallido de esa línea (1, 2, …). */
  attempt?: number | null;
  /** Intento final que no alcanzó el umbral. */
  failed?: boolean;
  /** Línea del usuario que no se llegó a decir al cerrar el ensayo. */
  unreached?: boolean;
  /** Nombre del participante presencial que dijo la línea (fase 2). */
  participantName?: string | null;
};

export type LocalRehearsalReport = {
  scriptTitle: string;
  sceneTitle: string;
  sceneLocation: string | null;
  characterName: string;
  mode: string;
  aiDifficulty: number;
  startedAt: string;
  endedAt: string;
  completedLines: number;
  totalLines: number;
  skippedLines: number;
  repeatedLines: number;
  memorization: number;
  clarity: number;
  expression: number;
  rhythm: number;
  projection: number;
  score: number;
  feedback: string;
  feedbackSource?: string;
  feedbackModel?: string | null;
  feedbackReason?: string | null;
  /** Métricas v2 (Ritmo/Proyección locales; Claridad/Expresión vía rúbrica por defecto). */
  metricsV2?: {
    rhythm: {
      value: number | null;
      status: string;
      motivo: string | null;
      details: Array<Record<string, unknown>>;
      evaluated?: number;
      attempted?: number;
      planned?: number;
    };
    projection: {
      value: number | null;
      status: string;
      motivo: string | null;
      details: Array<Record<string, unknown>>;
      evaluated?: number;
      attempted?: number;
      planned?: number;
    };
    clarity?: {
      value: number | null;
      status: string;
      motivo: string | null;
      evaluated: number;
      attempted: number;
      planned?: number;
      source?: string;
    } | null;
    expression?: {
      value: number | null;
      status: string;
      motivo: string | null;
      evaluated: number;
      attempted: number;
      planned?: number;
      source?: string;
    } | null;
    memorization?: {
      value: number | null;
      status: string;
      motivo: string | null;
    } | null;
    coveragePartial?: boolean;
    rubricVersion?: string | null;
    interpretationMode?: "consejos" | "rubrica" | string | null;
  } | null;
  lineNotes?: RehearsalLineNote[];
  /** Elenco presencial de la sesión (compatible: ausente en reportes viejos). */
  sessionCast?: SessionCastMember[] | null;
  /** Métricas y notas por participante cuando hay 2+ humanos. */
  participants?: ParticipantReport[] | null;
  interpretation?: {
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
  } | null;
};

export type ReportContext = {
  script?: ScriptRecord | null;
  scene?: SceneRecord | null;
  selectedCharacter?: CharacterRecord | null;
  scriptId?: string | null;
  sceneId?: string | null;
  characterId?: string | null;
};

export function saveActiveRehearsal(rehearsal: ActiveRehearsal) {
  writeJson(sessionStorage, ACTIVE_KEY, rehearsal);
}

export function loadActiveRehearsal(): ActiveRehearsal | null {
  return readJson<ActiveRehearsal | null>(sessionStorage, ACTIVE_KEY, null, [
    LEGACY_STORAGE.activeRehearsal,
  ]);
}

export function clearActiveRehearsal() {
  removeKey(sessionStorage, ACTIVE_KEY);
}

export function saveLocalReport(report: LocalRehearsalReport, context?: ReportContext) {
  // El resumen en sessionStorage debe sobrevivir aunque el historial no quepa.
  try {
    writeJson(sessionStorage, REPORT_KEY, report);
  } catch (error) {
    console.warn("[Ensaya IA] No se pudo guardar el reporte en sessionStorage:", error);
  }
  try {
    appendLocalHistory(report, context);
  } catch (error) {
    console.warn("[Ensaya IA] No se pudo guardar el historial:", error);
    throw error;
  }
}

export function loadLocalReport(): LocalRehearsalReport | null {
  return readJson<LocalRehearsalReport | null>(sessionStorage, REPORT_KEY, null, [
    LEGACY_STORAGE.lastReport,
  ]);
}

type StoredHistoryEntry = RehearsalSummary & {
  lineNotes?: RehearsalLineNote[];
  interpretation?: LocalRehearsalReport["interpretation"];
  feedbackSource?: string | null;
  feedbackModel?: string | null;
  feedbackReason?: string | null;
  metricsV2?: LocalRehearsalReport["metricsV2"];
  sessionCast?: LocalRehearsalReport["sessionCast"];
  participants?: LocalRehearsalReport["participants"];
};

function readHistory() {
  return readJson<StoredHistoryEntry[]>(
    localStorage,
    HISTORY_KEY,
    [],
    [LEGACY_STORAGE.rehearsalHistory],
  );
}

export function listLocalHistory(limit = 10): RehearsalSummary[] {
  const userId = getLocalAuthUser()?.id ?? null;
  const rows = readHistory().filter((row) => {
    if (!userId) return false;
    // Entradas viejas sin user_id: no se muestran a otros; solo al usuario actual si coincide al re-guardar.
    return row.user_id === userId;
  });
  return rows.slice(0, limit);
}

/** Busca una entrada del historial local por id (del usuario actual). */
export function getLocalHistoryById(id: string): RehearsalSummary | null {
  if (!id) return null;
  return listLocalHistory(HISTORY_LIMIT).find((row) => row.id === id) ?? null;
}

/** Convierte un resumen de historial a reporte local y lo deja en sessionStorage. */
export function loadReportFromHistoryId(id: string): LocalRehearsalReport | null {
  const row = getLocalHistoryById(id);
  if (!row) return null;
  const detail = row as RehearsalSummary & {
    feedbackSource?: string;
    feedbackModel?: string | null;
    feedbackReason?: string | null;
    metricsV2?: LocalRehearsalReport["metricsV2"];
    lineNotes?: LocalRehearsalReport["lineNotes"];
    sessionCast?: LocalRehearsalReport["sessionCast"];
    participants?: LocalRehearsalReport["participants"];
    interpretation?: LocalRehearsalReport["interpretation"];
  };
  const report: LocalRehearsalReport = {
    scriptTitle: detail.script?.title ?? "Sin libreto",
    sceneTitle: detail.scene?.title ?? "Sin escena",
    sceneLocation: detail.scene?.location ?? detail.scene?.description ?? null,
    characterName: detail.selectedCharacter?.name ?? "Actor",
    mode: detail.mode,
    aiDifficulty: detail.ai_difficulty ?? 50,
    startedAt: detail.started_at,
    endedAt: detail.ended_at ?? detail.updated_at,
    completedLines: detail.completed_lines ?? 0,
    totalLines: detail.total_lines ?? 0,
    skippedLines: detail.skipped_lines ?? 0,
    repeatedLines: detail.repeated_lines ?? 0,
    memorization: detail.memorization_score ?? 0,
    clarity: detail.clarity_score ?? 0,
    expression: detail.expression_score ?? 0,
    rhythm: detail.rhythm_score ?? 0,
    projection: detail.projection_score ?? 0,
    score: detail.score ?? 0,
    feedback: detail.feedback_summary ?? "Sin retroalimentacion guardada.",
    feedbackSource: detail.feedbackSource === "gemini" ? "gemini" : "local",
    feedbackModel: detail.feedbackModel ?? null,
    feedbackReason: detail.feedbackReason ?? null,
    metricsV2: detail.metricsV2 ?? null,
    lineNotes: detail.lineNotes,
    sessionCast: detail.sessionCast ?? null,
    participants: detail.participants ?? null,
    interpretation: detail.interpretation ?? null,
  };
  writeJson(sessionStorage, REPORT_KEY, report);
  return report;
}

function appendLocalHistory(report: LocalRehearsalReport, context?: ReportContext) {
  if (!canUseBrowserStorage()) return;
  const now = new Date().toISOString();
  const userId = getLocalAuthUser()?.id ?? null;
  const scriptId = context?.scriptId ?? context?.script?.id ?? "local-script-unknown";
  const sceneId = context?.sceneId ?? context?.scene?.id ?? "local-scene-unknown";
  const summary: RehearsalSummary = {
    id: `local-session-${crypto.randomUUID()}`,
    ai_difficulty: report.aiDifficulty,
    allow_improv: true,
    clarity_score: report.clarity,
    completed_lines: report.completedLines,
    ended_at: report.endedAt,
    expression_score: report.expression,
    feedback_summary: report.feedback,
    feedback_enabled: true,
    memorization_score: report.memorization,
    mode: report.mode,
    projection_score: report.projection,
    repeated_lines: report.repeatedLines,
    rhythm_score: report.rhythm,
    scene_id: sceneId,
    score: report.score,
    selected_character_id: context?.characterId ?? context?.selectedCharacter?.id ?? null,
    script_id: scriptId,
    skipped_lines: report.skippedLines,
    started_at: report.startedAt,
    status: "completed",
    suggest_emotions: true,
    teleprompter_last_event: "Ensayo local con voz del navegador.",
    teleprompter_session_id: null,
    teleprompter_status: "stopped",
    total_lines: report.totalLines,
    updated_at: now,
    user_id: userId,
    script: context?.script ?? {
      id: scriptId,
      user_id: userId,
      title: report.scriptTitle,
      author: null,
      genre: null,
      act_count: 1,
      description: null,
      is_favorite: false,
      is_active: false,
      is_public: false,
      created_at: now,
      updated_at: now,
      raw_text: null,
      source_type: "local",
      imported_at: null,
      deleted_at: null,
    },
    scene: context?.scene ?? {
      id: sceneId,
      script_id: scriptId,
      title: report.sceneTitle,
      location: report.sceneLocation,
      description: null,
      sort_order: 1,
      created_at: now,
    },
    selectedCharacter: context?.selectedCharacter ?? null,
  };
  const detail = compactHistoryDetail({
    lineNotes: report.lineNotes,
    interpretation: report.interpretation ?? null,
    participants: report.participants as Array<Record<string, unknown>> | null | undefined,
    sessionCast: report.sessionCast as Array<Record<string, unknown>> | null | undefined,
    metricsV2: report.metricsV2 as Record<string, unknown> | null | undefined,
  });
  const entry: StoredHistoryEntry = {
    ...summary,
    lineNotes: detail.lineNotes,
    interpretation: detail.interpretation,
    feedbackSource: report.feedbackSource === "gemini" ? "gemini" : "local",
    feedbackModel: report.feedbackModel ?? null,
    feedbackReason: report.feedbackReason ?? null,
    metricsV2: (detail.metricsV2 as LocalRehearsalReport["metricsV2"]) ?? report.metricsV2 ?? null,
    sessionCast:
      (detail.sessionCast as LocalRehearsalReport["sessionCast"]) ?? report.sessionCast ?? null,
    participants:
      (detail.participants as LocalRehearsalReport["participants"]) ?? report.participants ?? null,
  };
  writeJson(
    localStorage,
    HISTORY_KEY,
    (() => {
      const previous = readHistory();
      const others = previous.filter((row) => row.user_id !== userId);
      const mine = [entry, ...previous.filter((row) => row.user_id === userId)].slice(
        0,
        HISTORY_LIMIT,
      );
      return [...mine, ...others];
    })(),
  );
}

export async function loadRecentRehearsalsSafe(limit = 3) {
  return listLocalHistory(limit);
}

export async function loadScriptsSafe(): Promise<ScriptRecord[]> {
  try {
    const scripts = await withTimeout(getScripts());
    if (scripts.length > 0) return scripts;
  } catch {
    // El catalogo local/demo sigue disponible si el remoto no responde.
  }
  return [getDemoScriptSetup().script!];
}

function setupMatchesRequest(
  setup: ScriptSetup | null | undefined,
  scriptId?: string,
  sceneId?: string,
): setup is ScriptSetup {
  if (!setup?.script || !scriptId || setup.script.id !== scriptId) return false;
  if (!sceneId) return true;
  return setup.scenes.some((scene) => scene.id === sceneId) || setup.scene?.id === sceneId;
}

export async function loadScriptSetupSafe(
  scriptId?: string,
  sceneId?: string,
): Promise<ScriptSetup> {
  try {
    const setup = await withTimeout(getScriptSetup(scriptId, sceneId));
    if (setup.script && setup.lines.length > 0) {
      return {
        ...setup,
        lines: consolidateScriptLines(setup.lines),
      };
    }
    // Escena elegida de un libreto local/remoto sin líneas: no sustituir por el demo.
    if (setupMatchesRequest(setup, scriptId, sceneId)) {
      return {
        ...setup,
        lines: consolidateScriptLines(setup.lines ?? []),
      };
    }
  } catch {
    // Escena del balcon empaquetada para la demo.
  }
  const local = scriptId ? getLocalScriptSetup(scriptId, sceneId) : null;
  if (setupMatchesRequest(local, scriptId, sceneId)) {
    return {
      ...local,
      lines: consolidateScriptLines(local.lines ?? []),
    };
  }
  return getDemoScriptSetup();
}

export async function startLocalRehearsal(draft: {
  scriptId: string;
  sceneId: string;
  selectedCharacterId: string;
  mode: string;
  aiDifficulty: number;
  suggestEmotions: boolean;
  allowImprov: boolean;
  feedbackEnabled: boolean;
  totalLines: number;
  source: "supabase" | "demo";
  grupoId?: string | null;
  remoto?: boolean;
  useProfileVoiceForAll?: boolean;
  sessionCast?: SessionCastMember[] | null;
}) {
  const active: ActiveRehearsal = {
    scriptId: draft.scriptId,
    sceneId: draft.sceneId,
    selectedCharacterId: draft.selectedCharacterId,
    mode: draft.mode,
    aiDifficulty: draft.aiDifficulty,
    suggestEmotions: draft.suggestEmotions,
    allowImprov: draft.allowImprov,
    feedbackEnabled: draft.feedbackEnabled,
    supabaseSessionId: null,
    startedAt: new Date().toISOString(),
    source: draft.source,
    grupoId: draft.grupoId ?? null,
    remoto: draft.remoto === true,
    useProfileVoiceForAll: draft.useProfileVoiceForAll ?? false,
    sessionCast: draft.sessionCast ?? null,
  };
  saveActiveRehearsal(active);
  return active;
}

export function defaultCharacterId(_characters: CharacterRecord[]): string | null {
  return null;
}

export function demoIds() {
  return {
    scriptId: DEMO_SCRIPT_ID,
    sceneId: DEMO_SCENE_ID,
    characterId: DEMO_ROMEO_ID,
    aiId: DEMO_JULIETA_ID,
  };
}
