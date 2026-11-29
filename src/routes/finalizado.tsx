import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  Calendar,
  Clock,
  Crown,
  Drama,
  Sparkles,
  BarChart3,
  Download,
  Check,
  RotateCcw,
  X,
  ChevronRight,
  FileEdit,
  Repeat,
  FileMusic,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { TopBar } from "@/components/TopBar";
import { DirectorAvatar } from "@/components/DirectorAvatar";
import { formatDuration, getPerfilUsuario } from "@/lib/rehearsal-data";
import { feedbackNotesOriginLine } from "@/lib/ai/feedback-label";
import { exportReportPdf, type ExportReportContext } from "@/lib/export-report";
import {
  loadLocalReport,
  loadRecentRehearsalsSafe,
  loadReportFromHistoryId,
  type LocalRehearsalReport,
} from "@/lib/rehearsal-runtime";
import { buildMetricBars, overallFromBars } from "@/lib/metrics-display";
import { notesForScoredReport } from "@/lib/participant-metrics";

export const Route = createFileRoute("/finalizado")({
  component: Finalizado,
});

function readSearchParam(search: unknown, key: string): string | undefined {
  if (typeof search === "string") {
    return (
      new URLSearchParams(search.startsWith("?") ? search : `?${search}`).get(key) ?? undefined
    );
  }
  if (search && typeof search === "object" && key in search) {
    const value = (search as Record<string, unknown>)[key];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  return undefined;
}

function Finalizado() {
  const nav = useNavigate();
  const historyId = useRouterState({
    select: (state) =>
      readSearchParam(state.location.search, "id") ??
      (typeof state.location.searchStr === "string"
        ? (new URLSearchParams(state.location.searchStr).get("id") ?? undefined)
        : undefined),
  });
  const [localReport, setLocalReport] = useState<LocalRehearsalReport | null>(null);
  const [reviewPanel, setReviewPanel] = useState<"errors" | "detail" | null>(null);
  const reviewRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!reviewPanel) return;
    reviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [reviewPanel]);
  useEffect(() => {
    if (historyId) {
      setLocalReport(loadReportFromHistoryId(historyId) ?? loadLocalReport());
      return;
    }
    setLocalReport(loadLocalReport());
  }, [historyId]);
  const { data: report, isLoading } = useQuery({
    queryKey: ["latest-rehearsal-report-v2", historyId ?? "latest"],
    queryFn: async () => {
      if (historyId) {
        const rows = await loadRecentRehearsalsSafe(20);
        return rows.find((row) => row.id === historyId) ?? null;
      }
      return loadRecentRehearsalsSafe(1).then((rows) => rows[0] ?? null);
    },
    enabled: !localReport,
    staleTime: 60_000,
  });
  const { data: profileData } = useQuery({
    queryKey: ["perfil-usuario"],
    queryFn: getPerfilUsuario,
  });
  const profile = profileData?.profile;
  const modeEarly = localReport?.mode ?? report?.mode ?? "individual";
  const metricBars = buildMetricBars({
    mode: modeEarly,
    memorization: localReport?.memorization ?? report?.memorization_score ?? 0,
    clarity: localReport?.clarity ?? report?.clarity_score ?? 0,
    expression: localReport?.expression ?? report?.expression_score ?? 0,
    rhythm: localReport?.rhythm ?? report?.rhythm_score ?? 0,
    projection: localReport?.projection ?? report?.projection_score ?? 0,
    metricsV2: localReport?.metricsV2 ?? null,
  });
  const participantBlocks = localReport?.participants?.length ? localReport.participants : null;
  const isGroupReport = Boolean(participantBlocks && participantBlocks.length >= 2);
  const measuredScores = metricBars.filter(
    (item) => typeof item.value === "number" && item.value > 0,
  );
  const fallbackOverall =
    localReport?.score ??
    report?.score ??
    (measuredScores.length
      ? Math.round(
          measuredScores.reduce((sum, item) => sum + (item.value as number), 0) /
            measuredScores.length,
        )
      : 0);
  const overallInfo = overallFromBars(
    metricBars,
    fallbackOverall,
    localReport?.metricsV2?.coveragePartial,
  );
  // En grupo el promedio ya está en report.score (sin proyección); no recalcular con barras mixtas.
  const overall = isGroupReport
    ? (localReport?.score ?? report?.score ?? overallInfo.score ?? 0)
    : (overallInfo.score ?? 0);
  const r = 56;
  const c = 2 * Math.PI * r;
  const offset = c - (overall / 100) * c;
  const completed = localReport?.completedLines ?? report?.completed_lines ?? 0;
  const total = localReport?.totalLines || report?.total_lines || completed || 1;
  const completedPercent = Math.min(100, Math.round((completed / total) * 100));
  const scriptTitle = localReport?.scriptTitle ?? report?.script?.title ?? "Sin libreto";
  const sceneTitle = localReport?.sceneTitle ?? report?.scene?.title ?? "Sin escena";
  const sceneLocation =
    localReport?.sceneLocation ?? report?.scene?.location ?? report?.scene?.description ?? "";
  const characterName = localReport?.characterName ?? report?.selectedCharacter?.name;
  const mode = modeEarly;
  const difficulty = localReport?.aiDifficulty ?? report?.ai_difficulty ?? 50;
  const startedAt = localReport?.startedAt ?? report?.started_at;
  const endedAt = localReport?.endedAt ?? report?.ended_at ?? null;
  const feedback =
    localReport?.feedback ??
    report?.feedback_summary ??
    "Completa un ensayo para generar retroalimentacion.";
  const repeated = localReport?.repeatedLines ?? report?.repeated_lines ?? 0;
  const highlights =
    report &&
    "highlights" in report &&
    Array.isArray((report as { highlights?: unknown }).highlights)
      ? (report as { highlights: { id: string; event_time: string; note: string }[] }).highlights
      : [];
  const allLineNotes = localReport?.lineNotes ?? [];
  // Solo líneas humanas (participantName); voz IA fuera. Lectura: escena completa.
  const lineNotes = notesForScoredReport(allLineNotes, modeEarly);
  const skippedFromNotes = lineNotes.filter((note) => note.skipped || note.unreached).length;
  const skipped = Math.max(
    localReport?.skippedLines ?? report?.skipped_lines ?? 0,
    skippedFromNotes,
  );
  const rhythmDetailByLine = new Map<string, Record<string, unknown>>();
  for (const row of localReport?.metricsV2?.rhythm?.details ?? []) {
    const lineId = typeof row.lineId === "string" ? row.lineId : "";
    if (lineId) rhythmDetailByLine.set(lineId, row);
  }
  const errorNotes = lineNotes.filter(
    (note) =>
      note.skipped ||
      note.failed ||
      note.unreached ||
      (typeof note.score === "number" && note.score < 0.7),
  );

  function formatRhythmDetail(row: Record<string, unknown> | undefined) {
    if (!row) return null;
    const dur =
      typeof row.duracionParlamentoMs === "number"
        ? `${(row.duracionParlamentoMs / 1000).toFixed(1)} s`
        : "—";
    const ppm =
      typeof row.palabrasPorMinuto === "number" ? `${Math.round(row.palabrasPorMinuto)} ppm` : "—";
    const demora =
      typeof row.demoraEntradaMs === "number" ? `${Math.round(row.demoraEntradaMs)} ms` : "—";
    const silencios = Array.isArray(row.silenciosInternosMs)
      ? row.silenciosInternosMs.length === 0
        ? "ninguno"
        : (row.silenciosInternosMs as number[]).map((ms) => `${Math.round(ms)} ms`).join(", ")
      : "—";
    return `Ritmo · duración ${dur} · ${ppm} · demora ${demora} · silencios ${silencios}`;
  }
  const sceneDone = total > 0 && completed >= total;

  function resolveExportReport(): LocalRehearsalReport | null {
    if (localReport) return localReport;
    if (historyId) {
      const fromHistory = loadReportFromHistoryId(historyId);
      if (fromHistory) {
        setLocalReport(fromHistory);
        return fromHistory;
      }
    }
    const fromSession = loadLocalReport();
    if (fromSession) {
      setLocalReport(fromSession);
      return fromSession;
    }
    return null;
  }

  function buildExportContext(report: LocalRehearsalReport): ExportReportContext {
    const exportNotes = notesForScoredReport(report.lineNotes ?? [], report.mode || mode);
    const exportSkipped = Math.max(
      report.skippedLines,
      exportNotes.filter((note) => note.skipped || note.unreached).length,
    );
    return {
      report,
      metricBars: buildMetricBars({
        mode: report.mode || mode,
        memorization: report.memorization,
        clarity: report.clarity,
        expression: report.expression,
        rhythm: report.rhythm,
        projection: report.projection,
        metricsV2: report.metricsV2 ?? null,
      }),
      completed: report.completedLines,
      total: report.totalLines || report.completedLines || 1,
      repeated: report.repeatedLines,
      skipped: exportSkipped,
      characterName: characterName ?? report.characterName,
      modeLabel: modeLabel(report.mode || mode),
      difficultyLabel: difficultyLabel(report.aiDifficulty ?? difficulty),
      dateLabel: formatDate(report.startedAt || startedAt),
    };
  }

  function handleExportPdf() {
    const report = resolveExportReport();
    if (!report) {
      toast.error("No hay reporte local para exportar a PDF.");
      return;
    }
    try {
      exportReportPdf(buildExportContext(report));
      toast.success("Diálogo de impresión abierto");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo abrir el PDF.");
    }
  }

  return (
    <AppShell>
      <TopBar
        back={{ to: "/ensayo", label: "Modo ensayo", className: "text-brand hover:text-primary" }}
      />

      {isLoading && !localReport && (
        <div className="bg-card border border-border/60 rounded-xl p-4 mb-5 text-sm text-muted-foreground">
          Cargando reporte...
        </div>
      )}

      <section className="relative rounded-2xl bg-stage border border-border/60 overflow-hidden p-8 lg:p-10 mb-6">
        <div className="absolute inset-0 bg-spotlight pointer-events-none" />
        <div className="relative grid lg:grid-cols-[1fr_auto] gap-6 items-center">
          <div>
            <p className="text-[11px] tracking-[0.3em] text-muted-foreground uppercase mb-3">
              Ensayo finalizado
            </p>
            <h1 className="font-display text-4xl lg:text-5xl mb-2">
              Buen trabajo, {profile?.display_name ?? "actor"}{" "}
              <Sparkles className="inline w-7 h-7 text-primary" />
            </h1>
            <p className="text-muted-foreground">
              {localReport || report
                ? "Reporte del ensayo (voz del navegador y notas opcionales)."
                : "No hay una sesión registrada todavía."}
            </p>
          </div>
          <Drama className="w-32 h-32 text-primary/70" strokeWidth={0.8} />
        </div>
      </section>

      <div className="grid lg:grid-cols-2 gap-5 mb-5">
        <div className="bg-card border border-border/60 rounded-xl p-5">
          <h3 className="font-medium mb-4">Resumen de la sesión</h3>
          <dl className="space-y-3 text-sm">
            <Row icon={BookOpen} k="Obra" v={scriptTitle} />
            <Row
              icon={Drama}
              k="Escena"
              v={
                <>
                  <span className="text-xs px-2 py-0.5 rounded-full border border-primary/40 text-primary mr-2">
                    {sceneTitle}
                  </span>
                  {sceneLocation}
                </>
              }
            />
            <Row
              icon={Crown}
              k={isGroupReport ? "Elenco" : "Personaje"}
              v={
                isGroupReport
                  ? participantBlocks!
                      .map(
                        (p) =>
                          `${p.participantName} (${p.characterNames.join(", ") || "sin personaje"})`,
                      )
                      .join(" · ")
                  : characterName
                    ? `${characterName} (Tu)`
                    : "Sin personaje"
              }
            />
            <Row
              icon={Sparkles}
              k="Modo"
              v={`${modeLabel(mode)} - IA ${difficultyLabel(difficulty)}`}
            />
            <Row icon={Calendar} k="Fecha" v={formatDate(startedAt)} />
            <Row
              icon={Clock}
              k="Duracion"
              v={startedAt ? formatDuration(startedAt, endedAt) : "Sin duracion"}
            />
          </dl>
        </div>

        {!isGroupReport ? (
          <div className="bg-card border border-border/60 rounded-xl p-5">
            <h3 className="font-medium mb-4">Tu desempeno</h3>
            <div className="grid grid-cols-[auto_1fr] gap-6 items-center">
              <div className="relative w-36 h-36">
                <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
                  <circle
                    cx="64"
                    cy="64"
                    r={r}
                    stroke="var(--border)"
                    strokeWidth="8"
                    fill="none"
                  />
                  <circle
                    cx="64"
                    cy="64"
                    r={r}
                    stroke="url(#g)"
                    strokeWidth="8"
                    fill="none"
                    strokeDasharray={c}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                  />
                  <defs>
                    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="var(--primary-hover)" />
                      <stop offset="100%" stopColor="var(--primary)" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="absolute inset-0 grid place-items-center">
                  <div className="text-center">
                    <div className="text-3xl font-display text-primary">
                      {overallInfo.score == null ? "—" : `${overall}%`}
                    </div>
                    <div className="text-[10px] text-muted-foreground tracking-widest uppercase">
                      {overallInfo.label}
                    </div>
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                {metricBars.map((score) => (
                  <div key={score.key}>
                    <div className="flex justify-between text-xs mb-1 gap-2">
                      <span className="text-muted-foreground">{score.label}</span>
                      <span className="text-right">{score.display}</span>
                    </div>
                    {score.showBar && typeof score.value === "number" ? (
                      <div className="h-1 rounded-full bg-surface overflow-hidden">
                        <div
                          className="h-full bg-primary-gradient"
                          style={{ width: `${score.value}%` }}
                        />
                      </div>
                    ) : (
                      <div className="h-1 rounded-full bg-surface/60" />
                    )}
                    {score.detail ? (
                      <p className="mt-0.5 text-[10px] text-muted-foreground">{score.detail}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
            <DirectorAvatar
              mode="feedback"
              text={feedback}
              score={mode === "lectura" ? undefined : overall}
              className="mt-4"
            />
            <p className="mt-2 text-[11px] text-muted-foreground">
              {feedbackNotesOriginLine(localReport?.feedbackSource)}
            </p>
          </div>
        ) : (
          <div className="bg-card border border-border/60 rounded-xl p-5">
            <h3 className="font-medium mb-2">Ensayo presencial</h3>
            <p className="text-sm text-muted-foreground mb-3">
              Hay un bloque de métricas por cada persona. La proyección no se evalúa en grupo.
            </p>
            <div className="text-3xl font-display text-primary">{overall}%</div>
            <div className="text-[10px] text-muted-foreground tracking-widest uppercase">
              Promedio del elenco
            </div>
          </div>
        )}
      </div>

      {isGroupReport
        ? participantBlocks!.map((person) => {
            const bars = buildMetricBars({
              mode: modeEarly,
              memorization: person.memorization,
              clarity: person.clarity,
              expression: person.expression,
              rhythm: person.rhythm,
              projection: person.projection,
              metricsV2: person.metricsV2,
            });
            return (
              <div
                key={person.participantName}
                className="bg-card border border-border/60 rounded-xl p-5 mb-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                  <div>
                    <h3 className="font-medium text-lg">{person.participantName}</h3>
                    <p className="text-xs text-muted-foreground">
                      {person.characterNames.join(", ") || "Sin personaje"}
                    </p>
                  </div>
                  <div className="text-2xl font-display text-primary">{person.score}%</div>
                </div>
                <div className="space-y-2 mb-4">
                  {bars.map((score) => (
                    <div key={score.key}>
                      <div className="flex justify-between text-xs mb-1 gap-2">
                        <span className="text-muted-foreground">{score.label}</span>
                        <span className="text-right">{score.display}</span>
                      </div>
                      {score.showBar && typeof score.value === "number" ? (
                        <div className="h-1 rounded-full bg-surface overflow-hidden">
                          <div
                            className="h-full bg-primary-gradient"
                            style={{ width: `${score.value}%` }}
                          />
                        </div>
                      ) : (
                        <div className="h-1 rounded-full bg-surface/60" />
                      )}
                      {score.detail ? (
                        <p className="mt-0.5 text-[10px] text-muted-foreground">{score.detail}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
                {person.feedback ? (
                  <p className="text-sm text-muted-foreground border-t border-border/40 pt-3">
                    {person.feedback}
                  </p>
                ) : null}
                {person.lineNotes?.length ? (
                  <div className="mt-4 space-y-2 border-t border-border/40 pt-3">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">
                      Notas de sus líneas
                    </p>
                    {person.lineNotes.map((note) => (
                      <div
                        key={`${person.participantName}-${note.lineId}-${note.order}`}
                        className="rounded-lg border border-border/50 bg-surface p-3 text-sm"
                      >
                        <div className="flex justify-between text-xs text-muted-foreground mb-1">
                          <span>
                            {note.order}. {note.characterName}
                          </span>
                          <span>
                            {typeof note.score === "number"
                              ? `${Math.round(note.score * 100)}%`
                              : note.skipped
                                ? "Omitida"
                                : "—"}
                          </span>
                        </div>
                        <p>{note.text}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        : null}

      <div className="grid lg:grid-cols-3 gap-5 mb-6">
        <div className="bg-card border border-border/60 rounded-xl p-5">
          <h3 className="font-medium mb-3">Progreso de la escena</h3>
          <div className="flex justify-between text-xs mb-2">
            <span className="text-muted-foreground">
              {sceneDone ? "Completado" : `Incompleto (${completed} de ${total})`}
            </span>
            <span>
              {completed} / {total} líneas
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-surface mb-5 overflow-hidden">
            <div className="h-full bg-primary-gradient" style={{ width: `${completedPercent}%` }} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Stat icon={Check} value={`${completed}`} label="Líneas acertadas" tone="success" />
            <Stat icon={RotateCcw} value={`${repeated}`} label="Líneas repetidas" tone="primary" />
            <Stat icon={X} value={`${skipped}`} label="Líneas omitidas" tone="destructive" />
          </div>
        </div>

        <div className="bg-card border border-border/60 rounded-xl p-5">
          <h3 className="font-medium mb-3">Momentos destacados</h3>
          <div className="space-y-3">
            {highlights.map((highlight) => (
              <div key={highlight.id} className="flex items-start gap-3 text-sm">
                <span className="text-success font-mono text-xs mt-0.5">
                  {highlight.event_time}
                </span>
                <span className="text-foreground/90">{highlight.note}</span>
              </div>
            ))}
            {highlights.length === 0 && (
              <p className="text-sm text-muted-foreground">Sin momentos destacados guardados.</p>
            )}
          </div>
        </div>

        <div className="bg-card border border-border/60 rounded-xl p-5">
          <h3 className="font-medium mb-3">Siguientes pasos</h3>
          <div className="space-y-2">
            <Next
              icon={FileEdit}
              title="Revisar mis errores"
              sub="Ve las líneas que puedes mejorar"
              onClick={() => setReviewPanel((current) => (current === "errors" ? null : "errors"))}
            />
            <Next
              icon={Repeat}
              title="Repetir esta escena"
              sub="Practica nuevamente desde aquí"
              onClick={() => nav({ to: "/ensayo" })}
            />
            <Next
              icon={FileMusic}
              title="Continuar con la siguiente escena"
              sub="Sigue con otra escena del libreto"
              onClick={() => nav({ to: "/configuracion-ensayo" })}
            />
          </div>
        </div>
      </div>

      {reviewPanel && (
        <div ref={reviewRef} className="bg-card border border-border/60 rounded-xl p-5 mb-6">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="font-medium">
                {reviewPanel === "errors" ? "Líneas a mejorar" : "Reporte detallado"}
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                {reviewPanel === "errors"
                  ? "Omisiones, líneas no alcanzadas, baja coincidencia e intentos fallidos."
                  : isGroupReport
                    ? `${scriptTitle} · ${sceneTitle} · por participante`
                    : `${scriptTitle} · ${sceneTitle} · ${characterName ?? "Actor"}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReviewPanel(null)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Cerrar
            </button>
          </div>
          {reviewPanel === "detail" && isGroupReport && participantBlocks ? (
            <div className="space-y-6">
              {participantBlocks.map((person) => {
                const bars = buildMetricBars({
                  mode: modeEarly,
                  memorization: person.memorization,
                  clarity: person.clarity,
                  expression: person.expression,
                  rhythm: person.rhythm,
                  projection: person.projection,
                  metricsV2: person.metricsV2,
                });
                const personRhythm = new Map<string, Record<string, unknown>>();
                for (const row of person.metricsV2?.rhythm?.details ?? []) {
                  const lineId = typeof row.lineId === "string" ? row.lineId : "";
                  if (lineId) personRhythm.set(lineId, row);
                }
                const personNotes = person.lineNotes ?? [];
                return (
                  <div
                    key={`detail-${person.participantName}`}
                    className="border-t border-border/40 pt-4 first:border-t-0 first:pt-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                      <div>
                        <h4 className="font-medium">{person.participantName}</h4>
                        <p className="text-xs text-muted-foreground">
                          {person.characterNames.join(", ") || "Sin personaje"}
                        </p>
                      </div>
                      <div className="text-xl font-display text-primary">{person.score}%</div>
                    </div>
                    <div className="grid sm:grid-cols-5 gap-2 mb-4">
                      {bars.map((item) => (
                        <div
                          key={`${person.participantName}-${item.key}`}
                          className="rounded-lg border border-border/50 bg-surface p-3"
                        >
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {item.label}
                          </div>
                          <div className="text-lg font-medium mt-1">{item.display}</div>
                          {item.detail ? (
                            <p className="mt-1 text-[10px] text-muted-foreground leading-snug">
                              {item.detail}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    {person.interpretation ? (
                      <InterpretationDetail block={person.interpretation} notes={personNotes} />
                    ) : null}
                    {personNotes.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Sin líneas registradas para {person.participantName}.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {personNotes.map((note) => (
                          <div
                            key={`${person.participantName}-${note.lineId}-${note.order}`}
                            className="rounded-lg border border-border/50 bg-surface p-3 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground mb-1">
                              <span>
                                {note.order}. {note.characterName}
                              </span>
                              <span>
                                {note.unreached
                                  ? "No alcanzada"
                                  : note.failed
                                    ? `Intento ${note.attempt ?? 1} · ${Math.round((note.score ?? 0) * 100)}%`
                                    : note.skipped
                                      ? "Omitida"
                                      : note.score === null
                                        ? "Sin puntaje"
                                        : `${Math.round(note.score * 100)}%`}
                              </span>
                            </div>
                            <p className="text-foreground/90">{note.text}</p>
                            {note.spoken ? (
                              <p className="text-xs text-muted-foreground mt-1">
                                Dijiste: “{note.spoken}”
                              </p>
                            ) : null}
                            <p className="text-xs text-muted-foreground mt-1">
                              {formatRhythmDetail(personRhythm.get(note.lineId)) ??
                                "Ritmo · sin toma analizada de esta línea"}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              {reviewPanel === "detail" && (
                <div className="grid sm:grid-cols-5 gap-2 mb-4">
                  {metricBars.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-lg border border-border/50 bg-surface p-3"
                    >
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {item.label}
                      </div>
                      <div className="text-lg font-medium mt-1">{item.display}</div>
                      {item.detail ? (
                        <p className="mt-1 text-[10px] text-muted-foreground leading-snug">
                          {item.detail}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              {reviewPanel === "detail" && localReport?.interpretation ? (
                <InterpretationDetail block={localReport.interpretation} notes={lineNotes} />
              ) : null}
              {(reviewPanel === "errors" ? errorNotes : lineNotes).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {reviewPanel === "errors"
                    ? lineNotes.length
                      ? "No hay líneas omitidas ni con baja coincidencia en este ensayo."
                      : "Termina un ensayo nuevo para ver las líneas que puedes mejorar."
                    : "No hay detalle por línea en este reporte. Vuelve a ensayar para generar el desglose."}
                </p>
              ) : (
                <div className="space-y-2">
                  {(reviewPanel === "errors" ? errorNotes : lineNotes).map((note) => (
                    <div
                      key={`${note.lineId}-${note.order}`}
                      className="rounded-lg border border-border/50 bg-surface p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground mb-1">
                        <span>
                          {note.order}. {note.characterName}
                        </span>
                        <span>
                          {note.unreached
                            ? "No alcanzada"
                            : note.failed
                              ? `Intento ${note.attempt ?? 1} · ${Math.round((note.score ?? 0) * 100)}%`
                              : note.skipped
                                ? "Omitida"
                                : note.score === null
                                  ? "Sin puntaje"
                                  : `${Math.round(note.score * 100)}%`}
                        </span>
                      </div>
                      <p className="text-foreground/90">{note.text}</p>
                      {note.spoken ? (
                        <p className="text-xs text-muted-foreground mt-1">
                          Dijiste: “{note.spoken}”
                        </p>
                      ) : null}
                      {reviewPanel === "detail" ? (
                        <p className="text-xs text-muted-foreground mt-1">
                          {formatRhythmDetail(rhythmDetailByLine.get(note.lineId)) ??
                            "Ritmo · sin toma analizada de esta línea"}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-card border border-border/60 rounded-xl p-4">
        <button
          onClick={() => setReviewPanel((current) => (current === "detail" ? null : "detail"))}
          className="inline-flex items-center gap-2 text-sm border border-border bg-surface rounded-lg px-4 py-2 hover:border-primary/40"
        >
          <BarChart3 className="w-4 h-4" /> Ver reporte detallado
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-2 text-sm border border-border bg-surface rounded-lg px-4 py-2 hover:border-primary/40"
          >
            <Download className="w-4 h-4" /> Exportar reporte
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm bg-primary-gradient text-primary-foreground rounded-lg px-5 py-2 font-medium shadow-glow"
          >
            <Check className="w-4 h-4" /> Finalizar sesión
          </Link>
        </div>
      </div>
    </AppShell>
  );
}

function InterpretationDetail({
  block,
  notes,
}: {
  block: NonNullable<LocalRehearsalReport["interpretation"]>;
  notes: NonNullable<LocalRehearsalReport["lineNotes"]>;
}) {
  const byId = new Map(notes.map((note) => [note.lineId, note]));
  return (
    <div className="mb-4 space-y-3">
      <h4 className="text-sm font-medium">Consejos de interpretación (orientativos)</h4>
      <p className="text-xs text-muted-foreground">{block.disclaimer}</p>
      {block.notice ? <p className="text-xs text-muted-foreground">{block.notice}</p> : null}
      {block.lines.map((line) => {
        const note = byId.get(line.lineId);
        return (
          <div
            key={line.lineId}
            className="rounded-lg border border-border/50 bg-surface p-3 text-sm"
          >
            <p className="text-foreground/90">{note?.text ?? "Línea del ensayo"}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Emoción esperada: {line.expectedEmotion}
            </p>
            {line.detectedExpressions.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Esta línea no tuvo audio suficiente para detectar expresiones.
              </p>
            ) : (
              <ul className="mt-1 text-xs text-muted-foreground">
                {line.detectedExpressions.map((item) => (
                  <li key={`${line.lineId}-${item.name}`}>
                    {item.name} · {Math.round(item.score * 100)}
                  </li>
                ))}
              </ul>
            )}
            {line.alignment === "sin_audio" ? (
              <p className="mt-1 text-xs text-muted-foreground">
                No se analizó audio de esta línea.
              </p>
            ) : null}
            {line.intonation ? <p className="mt-1 text-xs">Entonación: {line.intonation}</p> : null}
            {line.pauses ? <p className="mt-1 text-xs">Pausas: {line.pauses}</p> : null}
            {line.volume ? <p className="mt-1 text-xs">Volumen: {line.volume}</p> : null}
            {line.rhythm ? <p className="mt-1 text-xs">Ritmo: {line.rhythm}</p> : null}
            {line.intention ? <p className="mt-1 text-xs">Intención: {line.intention}</p> : null}
            {line.tips ? <p className="mt-2 text-sm">{line.tips}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function Row({ icon: Icon, k, v }: { icon: typeof BookOpen; k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Icon className="w-4 h-4 text-muted-foreground" />
      <dt className="text-muted-foreground w-24 text-xs">{k}</dt>
      <dd className="flex-1 text-sm flex items-center flex-wrap">{v}</dd>
    </div>
  );
}

function Stat({
  icon: Icon,
  value,
  label,
  tone,
}: {
  icon: typeof Check;
  value: string;
  label: string;
  tone: "success" | "primary" | "destructive";
}) {
  const colors = {
    success: "text-success border-success/30",
    primary: "text-primary border-primary/30",
    destructive: "text-destructive border-destructive/30",
  }[tone];
  return (
    <div className="text-center">
      <div className={`w-9 h-9 mx-auto mb-1 rounded-full border grid place-items-center ${colors}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="text-xl font-display">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  );
}

function Next({
  icon: Icon,
  title,
  sub,
  onClick,
}: {
  icon: typeof FileEdit;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-start gap-3 p-2.5 rounded-lg bg-surface border border-border/40 hover:border-primary/40 transition text-left"
    >
      <Icon className="w-4 h-4 text-primary mt-0.5" />
      <div className="flex-1">
        <div className="text-sm">{title}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </div>
      <ChevronRight className="w-4 h-4 text-muted-foreground" />
    </button>
  );
}

function formatDate(value?: string) {
  if (!value) return "Sin fecha";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin fecha";
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function difficultyLabel(value: number) {
  if (value < 33) return "facil";
  if (value < 66) return "media";
  return "alta";
}

function modeLabel(value: string) {
  if (value === "grupo") return "En grupo";
  if (value === "lectura") return "Lectura";
  return "Individual";
}
