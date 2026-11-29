/**
 * Extracción geométrica de PDFs para libretos teatrales y cinematográficos.
 *
 * Usa coordenadas (X, Y) vía pdfjs-dist (en extractGeometricLines) para
 * reconstruir renglones y detectar páginas a dos columnas, en lugar de aplanar
 * todo el contenido de cada página en un solo renglón.
 */

import { extractGeometricLines } from "@/lib/ai/script-parser";
import { bloquesDesdePdf, bloquesDesdeTexto, type TextoBloque } from "@/lib/script-import/bloques";

export type ScriptFileContents = {
  rawText: string;
  /** Renglones en orden de lectura, con los límites de párrafo de la fuente. */
  blocks: TextoBloque[];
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

  const blocks = bloquesDesdePdf(lines);
  return { rawText: blocks.map((block) => block.texto).join("\n"), blocks };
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
  return { rawText, blocks: bloquesDesdeTexto(rawText) };
}
