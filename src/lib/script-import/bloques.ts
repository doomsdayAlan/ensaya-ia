import type { RawPdfLine } from "../ai/script-parser";

export type TextoBloque = { id: string; texto: string; inicioParrafo?: boolean };

export function bloquesDesdeTexto(rawText: string): TextoBloque[] {
  const bloques: TextoBloque[] = [];
  let inicioParrafo = true;
  for (const texto of rawText.replace(/\r\n?|\f/gu, "\n").split("\n")) {
    if (!texto.trim()) {
      inicioParrafo = true;
      continue;
    }
    bloques.push({ id: "b" + (bloques.length + 1), texto: texto.trim(), inicioParrafo });
    inicioParrafo = false;
  }
  return bloques;
}

export function bloquesDesdePdf(lineas: RawPdfLine[]): TextoBloque[] {
  const distancias = new Map<number, number[]>();
  for (let i = 1; i < lineas.length; i++) {
    const anterior = lineas[i - 1];
    const actual = lineas[i];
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
  return lineas.map((linea, index) => {
    const anterior = lineas[index - 1];
    const inicioParrafo =
      !anterior ||
      (anterior.page === linea.page &&
        anterior.y - linea.y > (interlineado.get(linea.page) ?? 16) * 1.65);
    return { id: "b" + (index + 1), texto: linea.text, inicioParrafo };
  });
}

type Obra = { titulo: string; bloques: TextoBloque[] };

const reparto = /^(?:personajes|reparto)\s*:/iu;
const escena = /^(?:acto|escena|cuadro|jornada)\s|^en la siguiente escena\b/iu;
const rotulo = /^\p{Lu}[\p{L}\p{M} .'-]{0,50}:\s*\S/u;

function tituloDeObra(bloque: TextoBloque, juntoAlReparto: boolean) {
  const marcado = /^#{1,6}\s+/u.test(bloque.texto);
  const texto = bloque.texto
    .replace(/^#{1,6}\s+/u, "")
    .trim()
    .replace(/\.$/u, "");
  if (!juntoAlReparto && !bloque.inicioParrafo) return "";
  if (escena.test(texto) || /^(?:fin|gui[oó]n|introducci[oó]n)$/iu.test(texto)) return "";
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
    if (!reparto.test(bloque.texto)) {
      if (
        rotulo.test(bloque.texto) &&
        !/^(?:lugar|intenci[oó]n|audio|luces)\b/iu.test(bloque.texto)
      )
        ultimoParlamento = indice;
      continue;
    }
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
