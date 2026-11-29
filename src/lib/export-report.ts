/** Exportación de reportes de ensayo a PDF (impresión del navegador). */

import type { MetricBarView } from "@/lib/metrics-display";
import { buildMetricBars } from "@/lib/metrics-display";
import { notesForScoredReport } from "@/lib/participant-metrics";
import type { LocalRehearsalReport } from "@/lib/rehearsal-runtime";
import { feedbackNotesOriginLine } from "@/lib/ai/feedback-label";

export type ExportReportContext = {
  report: LocalRehearsalReport;
  metricBars: MetricBarView[];
  completed: number;
  total: number;
  repeated: number;
  skipped: number;
  characterName: string;
  modeLabel: string;
  difficultyLabel: string;
  dateLabel: string;
};

function slugPart(value: string) {
  const cleaned = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 48);
  return cleaned || "escena";
}

function dateStamp(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function reportExportBasename(sceneTitle: string, startedAt?: string) {
  return `reporte-ensayo-${slugPart(sceneTitle)}-${dateStamp(startedAt)}`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function lineState(note: NonNullable<LocalRehearsalReport["lineNotes"]>[number]) {
  if (note.unreached) return "No alcanzada";
  if (note.failed) return "Fallida";
  if (note.skipped) return "Omitida";
  if (note.score === null) return "Sin puntaje";
  return "Aceptada";
}

function detailMap(
  details: Array<Record<string, unknown>> | undefined,
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const row of details ?? []) {
    const id = typeof row.lineId === "string" ? row.lineId : "";
    if (id) map.set(id, row);
  }
  return map;
}

function metricsTableRows(bars: MetricBarView[]) {
  return bars
    .map((bar) => {
      const note = bar.detail ? escapeHtml(bar.detail) : "—";
      return `<tr><td>${escapeHtml(bar.label)}</td><td>${escapeHtml(bar.display)}</td><td>${note}</td></tr>`;
    })
    .join("");
}

function lineNoteBlocks(
  notes: NonNullable<LocalRehearsalReport["lineNotes"]>,
  rhythmByLine: Map<string, Record<string, unknown>>,
) {
  return notes
    .map((note) => {
      const rhythm = rhythmByLine.get(note.lineId);
      const coincidencia =
        typeof note.score === "number" ? `${Math.round(note.score * 100)}%` : "—";
      const ritmoBits: string[] = [];
      if (typeof rhythm?.duracionParlamentoMs === "number") {
        ritmoBits.push(`duración ${(rhythm.duracionParlamentoMs / 1000).toFixed(1)} s`);
      }
      if (typeof rhythm?.palabrasPorMinuto === "number") {
        ritmoBits.push(`${Math.round(rhythm.palabrasPorMinuto)} ppm`);
      }
      if (typeof rhythm?.demoraEntradaMs === "number") {
        ritmoBits.push(`demora ${Math.round(rhythm.demoraEntradaMs)} ms`);
      }
      if (Array.isArray(rhythm?.silenciosInternosMs)) {
        const list = rhythm.silenciosInternosMs as number[];
        ritmoBits.push(
          list.length
            ? `silencios ${list.map((ms) => `${Math.round(ms)} ms`).join(", ")}`
            : "sin silencios",
        );
      }
      return `<article class="line">
        <h3>${escapeHtml(String(note.order))}. ${escapeHtml(note.characterName)} · ${escapeHtml(lineState(note))} · ${escapeHtml(coincidencia)}</h3>
        <p><strong>Texto:</strong> ${escapeHtml(note.text)}</p>
        <p><strong>Dicho:</strong> ${escapeHtml(note.spoken?.trim() || "—")}</p>
        <p><strong>Ritmo:</strong> ${escapeHtml(ritmoBits.join(" · ") || "sin toma analizada")}</p>
      </article>`;
    })
    .join("");
}

function buildReportHtml(ctx: ExportReportContext, basename: string) {
  const report = ctx.report;
  const rhythmByLine = detailMap(report.metricsV2?.rhythm?.details);
  const notesOrigin = feedbackNotesOriginLine(report.feedbackSource);
  const participants = report.participants?.length ? report.participants : null;
  const isGroup = Boolean(participants && participants.length >= 2);

  const metricsRows = metricsTableRows(ctx.metricBars);

  const scoredNotes = notesForScoredReport(report.lineNotes ?? [], report.mode);
  const lineBlocks = lineNoteBlocks(scoredNotes, rhythmByLine);

  const adviceBlocks = (report.interpretation?.lines ?? [])
    .map((line) => {
      const note = scoredNotes.find((n) => n.lineId === line.lineId);
      return `<article class="line">
        <h3>${escapeHtml(note?.text ?? "Línea del ensayo")}</h3>
        <p><strong>Emoción esperada:</strong> ${escapeHtml(line.expectedEmotion)}</p>
        <p>${escapeHtml(line.tips || "Sin consejo.")}</p>
      </article>`;
    })
    .join("");

  const castLine = isGroup
    ? participants!
        .map((p) => `${p.participantName} (${p.characterNames.join(", ") || "sin personaje"})`)
        .join(" · ")
    : ctx.characterName || report.characterName;

  function interpretationBlocks(
    interpretation: LocalRehearsalReport["interpretation"],
    notes: NonNullable<LocalRehearsalReport["lineNotes"]>,
  ) {
    if (!interpretation) return "";
    const linesHtml = (interpretation.lines ?? [])
      .map((line) => {
        const note = notes.find((n) => n.lineId === line.lineId);
        return `<article class="line">
        <h3>${escapeHtml(note?.text ?? "Línea del ensayo")}</h3>
        <p><strong>Emoción esperada:</strong> ${escapeHtml(line.expectedEmotion)}</p>
        <p>${escapeHtml(line.tips || "Sin consejo.")}</p>
      </article>`;
      })
      .join("");
    return `<h3>Consejos de interpretación</h3>
  <p>${escapeHtml(interpretation.disclaimer || "")}</p>
  ${interpretation.notice ? `<p>${escapeHtml(interpretation.notice)}</p>` : ""}
  ${linesHtml || `<p>${escapeHtml(interpretation.notice || "Sin consejos de interpretación.")}</p>`}`;
  }

  const participantSections = isGroup
    ? participants!
        .map((person) => {
          const bars = buildMetricBars({
            mode: report.mode,
            memorization: person.memorization,
            clarity: person.clarity,
            expression: person.expression,
            rhythm: person.rhythm,
            projection: person.projection,
            metricsV2: person.metricsV2,
          });
          const personRhythm = detailMap(person.metricsV2?.rhythm?.details);
          const personNotes = person.lineNotes ?? [];
          const notesHtml = lineNoteBlocks(personNotes, personRhythm);
          return `<section class="participant">
  <h2>${escapeHtml(person.participantName)} · ${escapeHtml(person.characterNames.join(", ") || "Sin personaje")} · ${person.score}%</h2>
  <table>
    <thead><tr><th>Métrica</th><th>Valor</th><th>Estado / nota</th></tr></thead>
    <tbody>${metricsTableRows(bars)}</tbody>
  </table>
  <p><strong>Notas:</strong> ${escapeHtml(person.feedback || "Sin notas.")}</p>
  <h3>Líneas de ${escapeHtml(person.participantName)}</h3>
  ${notesHtml || "<p>Sin líneas registradas.</p>"}
  ${interpretationBlocks(person.interpretation ?? null, personNotes)}
</section>`;
        })
        .join("\n")
    : "";

  const bodyContent = isGroup
    ? `<h2>Promedio del elenco</h2>
  <p><strong>Puntaje general:</strong> ${report.score}%</p>
  <p>La proyección no se evalúa en ensayo en grupo.</p>
  ${participantSections}`
    : `<h2>Métricas</h2>
  <table>
    <thead><tr><th>Métrica</th><th>Valor</th><th>Estado / nota</th></tr></thead>
    <tbody>${metricsRows}</tbody>
  </table>

  <h2>Progreso</h2>
  <p class="progress">
    <span><strong>Acertadas:</strong> ${ctx.completed}</span>
    <span><strong>Repetidas:</strong> ${ctx.repeated}</span>
    <span><strong>Omitidas:</strong> ${ctx.skipped}</span>
    <span><strong>Total:</strong> ${ctx.total}</span>
  </p>

  <h2>Notas del director</h2>
  <p>${escapeHtml(report.feedback || "Sin notas.")}</p>
  <p><strong>Origen:</strong> ${escapeHtml(notesOrigin)}</p>

  <h2>Desglose por línea</h2>
  ${lineBlocks || "<p>Sin líneas registradas.</p>"}

  <h2>Consejos de interpretación</h2>
  ${
    adviceBlocks ||
    `<p>${escapeHtml(report.interpretation?.notice || "Sin consejos de interpretación.")}</p>`
  }`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(basename)}</title>
  <style>
    /* Márgenes vía tabla (thead/tfoot + padding lateral): @page a menudo no aplica en iframe/Chrome. */
    @page { margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      font-family: "Segoe UI", Tahoma, sans-serif;
      color: #111;
      background: #fff;
      margin: 0;
      padding: 0;
      line-height: 1.45;
      font-size: 12pt;
    }
    table.page-frame {
      width: 100%;
      border-collapse: collapse;
      border: none;
      margin: 0;
    }
    table.page-frame > thead { display: table-header-group; }
    table.page-frame > tfoot { display: table-footer-group; }
    table.page-frame > thead > tr > td,
    table.page-frame > tfoot > tr > td {
      height: 30mm;
      border: none;
      padding: 0;
      background: transparent;
    }
    table.page-frame > tbody > tr > td.content {
      border: none;
      padding: 0 30mm;
      vertical-align: top;
    }
    h1 { font-size: 18pt; margin: 0 0 8px; }
    h2 { font-size: 13pt; margin: 24px 0 8px; page-break-after: avoid; }
    h3 { font-size: 11pt; margin: 0 0 6px; page-break-after: avoid; }
    p { margin: 4px 0; }
    .meta { margin-bottom: 16px; }
    .meta p { margin: 2px 0; }
    .content table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; }
    .content th, .content td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    .content th { background: #f3f3f3; }
    .line {
      border: 1px solid #ddd;
      padding: 10px 12px;
      margin: 0 0 10px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .participant { page-break-inside: avoid; margin-bottom: 20px; }
    .progress span { display: inline-block; margin-right: 16px; }
    @media print {
      html, body { padding: 0; margin: 0; background: #fff; color: #000; }
      .line, .content table tr, h2, h3 { page-break-inside: avoid; break-inside: avoid; }
      a { color: inherit; text-decoration: none; }
    }
  </style>
</head>
<body>
  <table class="page-frame">
    <thead><tr><td aria-hidden="true"></td></tr></thead>
    <tfoot><tr><td aria-hidden="true"></td></tr></tfoot>
    <tbody>
      <tr>
        <td class="content">
  <h1>ENSAYA IA – Reporte de ensayo</h1>
  <div class="meta">
    <p><strong>Obra:</strong> ${escapeHtml(report.scriptTitle)}</p>
    <p><strong>Escena:</strong> ${escapeHtml(report.sceneTitle)}</p>
    <p><strong>${isGroup ? "Elenco" : "Personaje"}:</strong> ${escapeHtml(castLine)}</p>
    <p><strong>Fecha:</strong> ${escapeHtml(ctx.dateLabel)}</p>
    <p><strong>Modo:</strong> ${escapeHtml(ctx.modeLabel)}</p>
    <p><strong>Realismo:</strong> ${escapeHtml(ctx.difficultyLabel)}</p>
  </div>

  ${bodyContent}
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}

/** Genera el PDF vía iframe oculto + diálogo de impresión del navegador. */
export function exportReportPdf(ctx: ExportReportContext) {
  const basename = reportExportBasename(ctx.report.sceneTitle, ctx.report.startedAt);
  const html = buildReportHtml(ctx, basename);

  const existing = document.getElementById("ensaya-ia-print-frame");
  if (existing) existing.remove();

  const iframe = document.createElement("iframe");
  iframe.id = "ensaya-ia-print-frame";
  iframe.setAttribute("title", basename);
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument ?? win?.document;
  if (!win || !doc) {
    iframe.remove();
    throw new Error("No se pudo preparar la vista de impresión.");
  }

  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const cleanup = () => {
    window.setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        /* ignore */
      }
    }, 1500);
  };

  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      win.focus();
      win.print();
    } catch (error) {
      cleanup();
      throw error instanceof Error ? error : new Error("No se pudo abrir el diálogo de impresión.");
    }
    cleanup();
  };

  // Imprimir en cuanto el documento del iframe esté listo (sin ventana emergente).
  if (doc.readyState === "complete") {
    triggerPrint();
  } else {
    iframe.addEventListener("load", () => triggerPrint(), { once: true });
  }

  return `${basename}.pdf`;
}
