/** Estados de barra para la pantalla finalizado (especificación v2 sección 5). */

export type MetricBarKey = "memorization" | "clarity" | "expression" | "rhythm" | "projection";

export type MetricBarView = {
  key: MetricBarKey;
  label: string;
  /** Valor numérico 0–100 si aplica; null = sin barra numérica. */
  value: number | null;
  /** Texto a la derecha de la etiqueta (porcentaje o estado). */
  display: string;
  /** Subtítulo de cobertura / motivo. */
  detail: string | null;
  /** Si false, no se pinta la barra de progreso. */
  showBar: boolean;
};

type MetricsV2Like = {
  rhythm?: { value: number | null; status?: string; motivo?: string | null } | null;
  projection?: { value: number | null; status?: string; motivo?: string | null } | null;
  clarity?: {
    value: number | null;
    status?: string;
    motivo?: string | null;
    evaluated?: number;
    attempted?: number;
    source?: string | null;
  } | null;
  expression?: {
    value: number | null;
    status?: string;
    motivo?: string | null;
    evaluated?: number;
    attempted?: number;
    source?: string | null;
  } | null;
  memorization?: { value: number | null; status?: string; motivo?: string | null } | null;
  coveragePartial?: boolean;
  interpretationMode?: "consejos" | "rubrica" | string | null;
} | null;

/** Aviso cuando el modo es consejos (valor local a propósito). */
export const LOCAL_AUDIO_DISCLAIMER = "Esta barra no analiza el audio";
/** Aviso cuando la rúbrica Gemini no respondió y se usa el respaldo por texto. */
export const TEXT_FALLBACK_DISCLAIMER = "Calculada con el texto; Gemini no respondió";

/** Resuelve el estado de Memorización v2 sin tocar scoreRehearsal. */
export function resolveMemorizationMetric(input: {
  isLectura: boolean;
  acceptedCount: number;
  finalTranscriptCount: number;
  sttError: string | null;
  hasSpokenNote: boolean;
  memorization: number;
  skipped: number;
  finishReason: "done" | "manual";
}): { value: number | null; status: string; motivo: string | null } {
  if (input.isLectura) {
    return { value: null, status: "no_aplica", motivo: "modo lectura" };
  }

  const noAccepted = input.acceptedCount === 0;
  const noSpoken = !input.hasSpokenNote;

  if (noAccepted && noSpoken && (input.finalTranscriptCount === 0 || input.sttError)) {
    // Finalizar sin hablar (sin fallo de STT) = omisiones registradas, no "Sin transcripción".
    if (!input.sttError && (input.finishReason === "manual" || input.skipped > 0)) {
      return {
        value: input.memorization,
        status: "ok",
        motivo: "omisión registrada",
      };
    }
    return {
      value: null,
      status: "sin_transcripcion",
      motivo: input.sttError ?? "sin transcripción usable",
    };
  }

  if (noAccepted && (input.hasSpokenNote || input.finalTranscriptCount > 0)) {
    return {
      value: input.memorization,
      status: "ok",
      motivo: "intentos sin coincidencia",
    };
  }

  if (input.sttError && input.acceptedCount > 0) {
    return {
      value: input.memorization,
      status: "ok",
      motivo: "evidencia incompleta",
    };
  }

  return { value: input.memorization, status: "ok", motivo: null };
}

function statusLabel(status: string | undefined, motivo: string | null | undefined): string {
  switch (status) {
    case "no_aplica":
      return "No aplica";
    case "sin_transcripcion":
      return "Sin transcripción";
    case "sin_evaluar":
      return "Sin evaluar";
    case "sin_audio":
      return "Sin evaluar";
    case "sin_pauta_ritmo":
      return "Sin pauta de ritmo";
    case "sin_referencia_fiable":
      return "Sin referencia fiable";
    case "muestra_parcial":
      return motivo ? `Muestra parcial · ${motivo}` : "Muestra parcial";
    default:
      return motivo?.trim() || "";
  }
}

function coverageLine(
  evaluated: number | undefined,
  attempted: number | undefined,
  status: string | undefined,
  motivo: string | null | undefined,
): string | null {
  if (typeof evaluated === "number" && typeof attempted === "number" && attempted > 0) {
    return `${evaluated} de ${attempted} líneas intentadas`;
  }
  const label = statusLabel(status, motivo);
  return label || null;
}

/**
 * Construye las cinco barras con estados v2 cuando hay metricsV2;
 * si no, usa los números clásicos del informe.
 */
export function buildMetricBars(input: {
  mode: string;
  memorization: number;
  clarity: number;
  expression: number;
  rhythm: number;
  projection: number;
  metricsV2?: MetricsV2Like;
}): MetricBarView[] {
  const m = input.metricsV2;
  const isLectura = input.mode === "lectura";

  const memorization: MetricBarView = (() => {
    if (isLectura || m?.memorization?.status === "no_aplica") {
      return {
        key: "memorization",
        label: "Memorizacion",
        value: null,
        display: "No aplica",
        detail: null,
        showBar: false,
      };
    }
    if (m?.memorization?.status === "sin_transcripcion") {
      return {
        key: "memorization",
        label: "Memorizacion",
        value: null,
        display: "Sin transcripción",
        detail: m.memorization.motivo ?? null,
        showBar: false,
      };
    }
    const memMotivo = m?.memorization?.motivo ?? null;
    return {
      key: "memorization",
      label: "Memorizacion",
      value: typeof m?.memorization?.value === "number" ? m.memorization.value : input.memorization,
      display: `${typeof m?.memorization?.value === "number" ? m.memorization.value : input.memorization}%`,
      detail: memMotivo,
      showBar: true,
    };
  })();

  const localVoiceDetail =
    m?.interpretationMode === "consejos"
      ? LOCAL_AUDIO_DISCLAIMER
      : m?.interpretationMode === "rubrica"
        ? TEXT_FALLBACK_DISCLAIMER
        : LOCAL_AUDIO_DISCLAIMER;

  const clarity: MetricBarView = (() => {
    if (m?.clarity) {
      if (m.clarity.value == null) {
        return {
          key: "clarity",
          label: "Claridad",
          value: null,
          display: statusLabel(m.clarity.status, m.clarity.motivo) || "Sin evaluar",
          detail: coverageLine(
            m.clarity.evaluated,
            m.clarity.attempted,
            m.clarity.status,
            m.clarity.motivo,
          ),
          showBar: false,
        };
      }
      return {
        key: "clarity",
        label: "Claridad",
        value: m.clarity.value,
        display: `${m.clarity.value}%`,
        detail: coverageLine(
          m.clarity.evaluated,
          m.clarity.attempted,
          m.clarity.status,
          m.clarity.motivo,
        ),
        showBar: true,
      };
    }
    return {
      key: "clarity",
      label: "Claridad",
      value: input.clarity,
      display: `${input.clarity}%`,
      detail: localVoiceDetail,
      showBar: true,
    };
  })();

  const expression: MetricBarView = (() => {
    if (m?.expression) {
      if (m.expression.value == null) {
        return {
          key: "expression",
          label: "Expresion",
          value: null,
          display: statusLabel(m.expression.status, m.expression.motivo) || "Sin evaluar",
          detail: coverageLine(
            m.expression.evaluated,
            m.expression.attempted,
            m.expression.status,
            m.expression.motivo,
          ),
          showBar: false,
        };
      }
      return {
        key: "expression",
        label: "Expresion",
        value: m.expression.value,
        display: `${m.expression.value}%`,
        detail: coverageLine(
          m.expression.evaluated,
          m.expression.attempted,
          m.expression.status,
          m.expression.motivo,
        ),
        showBar: true,
      };
    }
    return {
      key: "expression",
      label: "Expresion",
      value: input.expression,
      display: `${input.expression}%`,
      detail: localVoiceDetail,
      showBar: true,
    };
  })();

  const rhythm: MetricBarView = (() => {
    if (m?.rhythm) {
      if (m.rhythm.value == null) {
        return {
          key: "rhythm",
          label: "Ritmo",
          value: null,
          display: statusLabel(m.rhythm.status, m.rhythm.motivo) || "Sin evaluar",
          detail: m.rhythm.motivo ?? null,
          showBar: false,
        };
      }
      return {
        key: "rhythm",
        label: "Ritmo",
        value: m.rhythm.value,
        display: `${m.rhythm.value}%`,
        detail:
          m.rhythm.status === "muestra_parcial"
            ? statusLabel(m.rhythm.status, m.rhythm.motivo)
            : null,
        showBar: true,
      };
    }
    return {
      key: "rhythm",
      label: "Ritmo",
      value: input.rhythm,
      display: `${input.rhythm}%`,
      detail: null,
      showBar: true,
    };
  })();

  const projection: MetricBarView = (() => {
    if (m?.projection) {
      if (m.projection.value == null) {
        const groupSkip = (m.projection.motivo ?? "").toLowerCase().includes("ensayo en grupo");
        return {
          key: "projection",
          label: "Proyeccion",
          value: null,
          display: groupSkip
            ? "No se evalúa en ensayo en grupo"
            : statusLabel(m.projection.status, m.projection.motivo) || "Sin evaluar",
          detail: groupSkip ? "ensayo en grupo" : (m.projection.motivo ?? null),
          showBar: false,
        };
      }
      return {
        key: "projection",
        label: "Proyeccion",
        value: m.projection.value,
        display: `${m.projection.value}%`,
        detail:
          m.projection.status === "muestra_parcial" ||
          m.projection.status === "sin_referencia_fiable"
            ? statusLabel(m.projection.status, m.projection.motivo)
            : null,
        showBar: true,
      };
    }
    return {
      key: "projection",
      label: "Proyeccion",
      value: input.projection,
      display: `${input.projection}%`,
      detail: null,
      showBar: true,
    };
  })();

  return [clarity, expression, rhythm, projection, memorization];
}

export function overallFromBars(
  bars: MetricBarView[],
  fallbackScore: number,
  coveragePartial?: boolean,
): { score: number | null; label: string } {
  const numeric = bars.filter((b) => typeof b.value === "number");
  if (numeric.length < 5) {
    if (numeric.length === 0) return { score: null, label: "Sin nota global" };
    const avg = Math.round(numeric.reduce((s, b) => s + (b.value as number), 0) / numeric.length);
    return { score: avg, label: "Perfil parcial" };
  }
  const score =
    typeof fallbackScore === "number" && Number.isFinite(fallbackScore)
      ? fallbackScore
      : Math.round(numeric.reduce((s, b) => s + (b.value as number), 0) / 5);
  return {
    score,
    label: coveragePartial
      ? "Muestra parcial"
      : score >= 85
        ? "Muy bien"
        : score >= 70
          ? "Buen avance"
          : "En practica",
  };
}
