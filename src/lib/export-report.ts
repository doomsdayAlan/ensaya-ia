/** Exportación de reportes de ensayo (PDF / CSV / JSON). */

import type { MetricBarView } from "@/lib/metrics-display";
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

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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

function csvEscape(value: string | number | null | undefined) {
  const raw = value == null ? "" : String(value);
  if (/[",\n\r]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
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

export function exportReportJson(payload: unknown, sceneTitle: string, startedAt?: string) {
  const name = `${reportExportBasename(sceneTitle, startedAt)}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  downloadBlob(blob, name);
  return name;
}

export function exportReportCsv(ctx: ExportReportContext) {
  const rhythmByLine = detailMap(ctx.report.metricsV2?.rhythm?.details);
  const projectionByLine = detailMap(ctx.report.metricsV2?.projection?.details);
  const tipsByLine = new Map(
    (ctx.report.interpretation?.lines ?? []).map((line) => [line.lineId, line]),
  );
  const actorName = (ctx.characterName || ctx.report.characterName || "").trim().toLowerCase();

  const header = [
    "orden",
    "personaje",
    "es_actor",
    "texto",
    "dicho",
    "coincidencia_pct",
    "estado",
    "duracion_ms",
    "palabras_min",
    "demora_entrada_ms",
    "silencios_ms",
    "nivel_dbfs",
    "emocion_esperada",
    "consejo",
  ];

  const rows = (ctx.report.lineNotes ?? []).map((note) => {
    const rhythm = rhythmByLine.get(note.lineId);
    const projection = projectionByLine.get(note.lineId);
    const tip = tipsByLine.get(note.lineId);
    const silencios = Array.isArray(rhythm?.silenciosInternosMs)
      ? (rhythm?.silenciosInternosMs as number[]).join(";")
      : "";
    const esActor =
      !actorName || note.characterName.trim().toLowerCase() === actorName ? "sí" : "no";
    return [
      note.order,
      note.characterName,
      esActor,
      note.text,
      note.spoken ?? "",
      typeof note.score === "number" ? Math.round(note.score * 100) : "",
      lineState(note),
      typeof rhythm?.duracionParlamentoMs === "number"
        ? Math.round(rhythm.duracionParlamentoMs)
        : "",
      typeof rhythm?.palabrasPorMinuto === "number" ? Math.round(rhythm.palabrasPorMinuto) : "",
      typeof rhythm?.demoraEntradaMs === "number" ? Math.round(rhythm.demoraEntradaMs) : "",
      silencios,
      typeof projection?.nivelMedianaDbfs === "number"
        ? Number(projection.nivelMedianaDbfs).toFixed(1)
        : "",
      tip?.expectedEmotion ?? "",
      tip?.tips ?? "",
    ]
      .map(csvEscape)
      .join(",");
  });

  const csv = `\uFEFF${header.join(",")}\n${rows.join("\n")}\n`;
  const name = `${reportExportBasename(ctx.report.sceneTitle, ctx.report.startedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), name);
  return name;
}

export function exportReportPdf(ctx: ExportReportContext) {
  const report = ctx.report;
  const basename = reportExportBasename(report.sceneTitle, report.startedAt);
  const rhythmByLine = detailMap(report.metricsV2?.rhythm?.details);
  const notesOrigin = feedbackNotesOriginLine(report.feedbackSource);

  const metricsRows = ctx.metricBars
    .map((bar) => {
      const note = bar.detail ? escapeHtml(bar.detail) : "—";
      return `<tr><td>${escapeHtml(bar.label)}</td><td>${escapeHtml(bar.display)}</td><td>${note}</td></tr>`;
    })
    .join("");

  const lineBlocks = (report.lineNotes ?? [])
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

  const adviceBlocks = (report.interpretation?.lines ?? [])
    .map((line) => {
      const note = (report.lineNotes ?? []).find((n) => n.lineId === line.lineId);
      return `<article class="line">
        <h3>${escapeHtml(note?.text ?? "Línea del ensayo")}</h3>
        <p><strong>Emoción esperada:</strong> ${escapeHtml(line.expectedEmotion)}</p>
        <p>${escapeHtml(line.tips || "Sin consejo.")}</p>
      </article>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(basename)}</title>
  <style>
    @page { margin: 16mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", Tahoma, sans-serif;
      color: #111;
      background: #fff;
      margin: 0;
      padding: 24px;
      line-height: 1.45;
      font-size: 12pt;
    }
    h1 { font-size: 18pt; margin: 0 0 8px; }
    h2 { font-size: 13pt; margin: 24px 0 8px; page-break-after: avoid; }
    h3 { font-size: 11pt; margin: 0 0 6px; page-break-after: avoid; }
    p { margin: 4px 0; }
    .meta { margin-bottom: 16px; }
    .meta p { margin: 2px 0; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f3f3f3; }
    .line {
      border: 1px solid #ddd;
      padding: 10px 12px;
      margin: 0 0 10px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .progress span { display: inline-block; margin-right: 16px; }
    @media print {
      body { padding: 0; background: #fff; color: #000; }
      .line, tr, h2, h3 { page-break-inside: avoid; break-inside: avoid; }
      a { color: inherit; text-decoration: none; }
    }
  </style>
</head>
<body>
  <h1>ENSAYA IA – Reporte de ensayo</h1>
  <div class="meta">
    <p><strong>Obra:</strong> ${escapeHtml(report.scriptTitle)}</p>
    <p><strong>Escena:</strong> ${escapeHtml(report.sceneTitle)}</p>
    <p><strong>Personaje:</strong> ${escapeHtml(ctx.characterName || report.characterName)}</p>
    <p><strong>Fecha:</strong> ${escapeHtml(ctx.dateLabel)}</p>
    <p><strong>Modo:</strong> ${escapeHtml(ctx.modeLabel)}</p>
    <p><strong>Realismo:</strong> ${escapeHtml(ctx.difficultyLabel)}</p>
  </div>

  <h2>Métricas</h2>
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
  }

  <script>
    window.addEventListener("load", function () {
      setTimeout(function () { window.focus(); window.print(); }, 200);
    });
  </script>
</body>
</html>`;

  // Sin "noopener": window.open devolvería null y no podríamos escribir el HTML.
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) {
    throw new Error("El navegador bloqueó la ventana de impresión.");
  }
  try {
    win.opener = null;
  } catch {
    /* ignore */
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  try {
    win.focus();
    window.setTimeout(() => {
      try {
        win.print();
      } catch {
        /* el diálogo de impresión puede fallar en contextos restringidos */
      }
    }, 250);
  } catch {
    /* ignore */
  }
  return `${basename}.pdf`;
}
