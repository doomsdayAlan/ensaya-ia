/**
 * Extracción geométrica de PDFs para libretos teatrales y cinematográficos.
 *
 * Usa coordenadas (X, Y) vía pdfjs-dist (en extractGeometricLines) para
 * reconstruir renglones y detectar páginas a dos columnas, en lugar de aplanar
 * todo el contenido de cada página en un solo renglón.
 */

import { extractGeometricLines } from "@/lib/ai/script-parser";

export type ScriptFileContents = {
  rawText: string;
  /** Renglones ya ordenados (PDF geométrico o líneas de texto). Sin sanitizeRawText. */
  blocks: string[];
};

export async function extractPdfText(file: File): Promise<string> {
  const { rawText } = await extractPdfContents(file);
  return rawText;
}

export async function extractPdfContents(file: File): Promise<ScriptFileContents> {
  const data = new Uint8Array(await file.arrayBuffer());
  const lines = await extractGeometricLines(data);

  if (lines.length === 0) {
    throw new Error(
      "El PDF no contiene texto digital extraíble. Asegúrate de que no sea un escaneo o imagen.",
    );
  }

  const blocks = lines.map((l) => l.text).filter((text) => text.trim());
  return { rawText: blocks.join("\n"), blocks };
}

export async function readScriptFile(file: File): Promise<string> {
  const { rawText } = await readScriptContents(file);
  return rawText;
}

export async function readScriptContents(file: File): Promise<ScriptFileContents> {
  if (file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf") {
    return extractPdfContents(file);
  }
  const rawText = await file.text();
  const blocks = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim());
  return { rawText, blocks };
}
