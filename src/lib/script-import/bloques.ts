import type { RawPdfLine } from "../ai/script-parser";
import {
  detectarDivision,
  encabezadoDeReparto,
  encabezadoEditorial,
  normalizar,
  transicionDeEscena,
} from "./formatos";

export type TextoBloque = { id: string; texto: string; inicioParrafo?: boolean; pagina?: number };

const etiquetaPagina = /^(?:p[aá]g(?:ina)?\.?\s+)\d{1,4}(?:\s*(?:de|\/)\s*\d{1,4})?\s*$/iu;
const contadorPagina =
  /^(?:[-–—]\s*)?(?:\d{1,4}|[IVXLCDM]{1,8})(?:\s*\/\s*\d{1,4})?(?:\s*[-–—])?$/iu;
/** Viñeta de elenco: «• Sol», «● Narrador», «- Mateo». */
const vinetaDeElenco = /^\s*(?:[-–—•●*]\s+|\d+[.)]\s+)\S/u;
/** Fila tipica de numeros de pagina del indice (5 6 10 11 …). */
const filaNumerosDeIndice = /^(?:\d{1,4}(?:\s+\d{1,4}){1,})$/u;

export function bloquesDesdeTexto(rawText: string): TextoBloque[] {
  const bloques: TextoBloque[] = [];
  const paginas = rawText.replace(/\r\n?/gu, "\n").split("\f");
  for (const [indice, pagina] of paginas.entries()) {
    let inicioParrafo = indice === 0;
    for (const renglon of pagina.trim().split("\n")) {
      const texto = renglon.trim();
      if (!texto) {
        inicioParrafo = true;
        continue;
      }
      if (etiquetaPagina.test(texto)) continue;
      bloques.push({
        id: "b" + (bloques.length + 1),
        texto,
        inicioParrafo,
        ...(paginas.length > 1 ? { pagina: indice + 1 } : {}),
      });
      inicioParrafo = false;
    }
  }
  return bloques;
}

function limpiarMargenesPdf(lineas: RawPdfLine[]): RawPdfLine[] {
  const extremos = new Map<number, { max: number; min: number }>();
  for (const { page, y } of lineas) {
    const actual = extremos.get(page);
    extremos.set(page, { max: Math.max(y, actual?.max ?? y), min: Math.min(y, actual?.min ?? y) });
  }
  const grupos = new Map<string, RawPdfLine[]>();
  const ruido = new Set<RawPdfLine>();
  for (const linea of lineas) {
    const { text, page, y, pageHeight } = linea;
    const limpio = text.trim();
    const extremo = extremos.get(page)!;
    const arriba = pageHeight ? y >= pageHeight * 0.91 : y === extremo.max;
    const abajo = pageHeight ? y <= pageHeight * 0.09 : y === extremo.min && y < 75;
    if (etiquetaPagina.test(limpio) || ((arriba || abajo) && contadorPagina.test(limpio))) {
      ruido.add(linea);
      continue;
    }
    // Conservar controles y rótulos explícitos incluso en la primera línea de una página.
    if (
      (!arriba && !abajo) ||
      detectarDivision(limpio) ||
      encabezadoDeReparto.test(limpio) ||
      rotulo.test(limpio) ||
      /^[[(]/u.test(limpio) ||
      (!pageHeight && !/\s/u.test(limpio))
    )
      continue;
    const etiqueta = normalizar(limpio).replace(/(?:\s*[|–—-]\s*|\s+)\d{1,4}$/u, "");
    const clave = (arriba ? "encabezado " : "pie ") + etiqueta;
    const alineadas = grupos.get(clave) ?? [];
    for (const otra of alineadas) {
      if (otra.page !== page && Math.abs(otra.x - linea.x) <= 16 && Math.abs(otra.y - y) <= 12) {
        ruido.add(linea);
        ruido.add(otra);
      }
    }
    alineadas.push(linea);
    grupos.set(clave, alineadas);
  }
  return lineas.filter((linea) => !ruido.has(linea));
}

export function bloquesDesdePdf(lineas: RawPdfLine[]): TextoBloque[] {
  const contenido = limpiarMargenesPdf(lineas);
  const distancias = new Map<number, number[]>();
  for (let i = 1; i < contenido.length; i++) {
    const anterior = contenido[i - 1];
    const actual = contenido[i];
    const distancia = anterior.y - actual.y;
    if (actual.page !== anterior.page || distancia < 5) continue;
    const lista = distancias.get(actual.page) ?? [];
    lista.push(distancia);
    distancias.set(actual.page, lista);
  }
  const interlineado = new Map<number, number>();
  for (const [pagina, lista] of distancias) {
    lista.sort((a, b) => a - b);
    interlineado.set(pagina, lista[Math.floor((lista.length - 1) / 4)]);
  }
  return contenido.map((linea, index) => {
    const anterior = contenido[index - 1];
    const inicioParrafo =
      !anterior ||
      (anterior.page === linea.page &&
        anterior.y - linea.y > (interlineado.get(linea.page) ?? 16) * 1.65);
    return { id: "b" + (index + 1), texto: linea.text, inicioParrafo, pagina: linea.page };
  });
}

type Obra = { titulo: string; bloques: TextoBloque[] };

const rotulo = /^\p{Lu}[\p{L}\p{M} .'-]{0,50}:\s*\S/u;

/** Quita el numero de pagina al final de una entrada de indice («Primer acto 11»). */
function sinNumeroDePaginaFinal(texto: string) {
  return texto.replace(/\s+\d{1,4}$/u, "").trim();
}

/** Entrada tipica del indice / apartados editoriales (no elenco). */
function esBloqueDeIndice(texto: string): boolean {
  const crudo = texto.replace(/^#{1,6}\s+/u, "").trim();
  if (filaNumerosDeIndice.test(crudo) || contadorPagina.test(crudo)) return true;
  const base = sinNumeroDePaginaFinal(crudo);
  if (!base) return true;
  if (detectarDivision(base)) return true;
  if (encabezadoEditorial.test(base) || encabezadoEditorial.test(base.replace(/\.$/u, "")))
    return true;
  return /^(?:contenido|tabla de (?:contenido|contenidos)|[ií]ndice)$/iu.test(base);
}

/**
 * True si el encabezado abre un elenco real (nombres en la misma linea o viñetas/nombres debajo).
 * False si es solo una entrada del indice («Personajes … 10» seguida de actos/anexo).
 */
function encabezadoConElencoReal(bloques: TextoBloque[], indice: number): boolean {
  const cabecera = encabezadoDeReparto.exec(bloques[indice]?.texto.trim() ?? "");
  if (!cabecera) return false;
  if ((cabecera[1] ?? "").trim()) return true;

  for (let i = indice + 1; i < Math.min(bloques.length, indice + 16); i++) {
    const texto = bloques[i].texto.trim();
    if (!texto) continue;
    if (esBloqueDeIndice(texto)) return false;
    if (encabezadoDeReparto.test(texto)) return false;
    if (vinetaDeElenco.test(texto)) return true;
    // Nombre desnudo de elenco («Sol», «Don Pedro», «Doctora Alejandra»).
    if (
      /^\p{Lu}[\p{L}\p{M}.'-]*(?:\s+\p{Lu}[\p{L}\p{M}.'-]*){0,3}$/u.test(texto) &&
      texto.split(/\s+/u).length <= 4 &&
      !detectarDivision(texto) &&
      !encabezadoEditorial.test(texto)
    ) {
      return true;
    }
    // Prosa u otro contenido sin lista: no es elenco bajo este encabezado.
    return false;
  }
  return false;
}

function tituloDeObra(bloque: TextoBloque, juntoAlReparto: boolean) {
  const marcado = /^#{1,6}\s+/u.test(bloque.texto);
  const texto = bloque.texto
    .replace(/^#{1,6}\s+/u, "")
    .trim()
    .replace(/\.$/u, "");
  if (!juntoAlReparto && !bloque.inicioParrafo) return "";
  if (
    detectarDivision(texto) ||
    transicionDeEscena.test(normalizar(texto)) ||
    /^(?:fin|gui[oó]n|introducci[oó]n|buena\s+suerte)$/iu.test(texto)
  )
    return "";
  const palabras = texto.split(/\s+/u).length;
  // Un rótulo en mayúsculas puede estar al comienzo de un párrafo de diálogo.
  if (
    palabras > 9 ||
    (!marcado && texto === texto.toLocaleUpperCase("es") && (!juntoAlReparto || palabras === 1))
  )
    return "";
  return /^\p{Lu}[\p{L}\p{M}\p{N} ’'–-]{2,80}$/u.test(texto) ? texto : "";
}

/** Un nuevo reparto solo delimita otra obra si viene precedido de un título independiente. */
export function separarObras(bloques: TextoBloque[]): Obra[] {
  const inicios: Array<{ indice: number; titulo: string }> = [];
  let ultimoReparto = -1;
  let ultimoParlamento = -1;
  for (const [indice, bloque] of bloques.entries()) {
    if (!encabezadoDeReparto.test(bloque.texto)) {
      if (
        rotulo.test(bloque.texto) &&
        !/^(?:lugar|intenci[oó]n|audio|luces)\b/iu.test(bloque.texto)
      )
        ultimoParlamento = indice;
      continue;
    }
    // «Personajes» del indice (sin elenco debajo) no abre una obra.
    if (!encabezadoConElencoReal(bloques, indice)) continue;
    const anterior = bloques[indice - 1];
    const tituloContiguo = anterior && tituloDeObra(anterior, true);
    if (tituloContiguo && indice - 1 > ultimoReparto) {
      inicios.push({ indice: indice - 1, titulo: tituloContiguo });
    } else if (ultimoReparto === -1 || ultimoParlamento > ultimoReparto) {
      const piso = Math.max(0, ultimoReparto + 1, ultimoParlamento + 1, indice - 16);
      for (let candidato = indice - 1; candidato >= piso; candidato--) {
        const titulo = tituloDeObra(bloques[candidato], false);
        if (titulo) {
          inicios.push({ indice: candidato, titulo });
          break;
        }
      }
    }
    ultimoReparto = indice;
  }
  if (inicios.length < 2) return [];
  const titulos = new Set(inicios.map(({ titulo }) => titulo));
  return inicios.map(({ indice, titulo }, i) => ({
    titulo,
    bloques: bloques
      .slice(indice + 1, inicios[i + 1]?.indice)
      .filter((bloque) => !titulos.has(bloque.texto.trim().replace(/\.$/u, ""))),
  }));
}
