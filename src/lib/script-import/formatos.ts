export const normalizar = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300\u0301\u0308]/gu, "")
    .normalize("NFC")
    .trim()
    .toLocaleLowerCase("es")
    .replace(/\s+/gu, " ");

export function expandirTratamiento(nombre: string) {
  // Exige al menos dos letras tras D./D.ª (evita «D. R.» → «Don R»).
  return nombre.replace(
    /^(d\.|d(?:\.?ª|ña)\.?)\s+(?=\p{L}{2,})/iu,
    (_marca, abreviatura: string) => {
      const largo = abreviatura.toLocaleLowerCase("es") === "d." ? "Don" : "Doña";
      return (
        (nombre === nombre.toLocaleUpperCase("es") ? largo.toLocaleUpperCase("es") : largo) + " "
      );
    },
  );
}

export const clavePersonaje = (nombre: string) =>
  expandirTratamiento(nombre).normalize("NFC").trim().toLocaleLowerCase("es").replace(/\s+/gu, " ");

export const claveSinAcentos = (nombre: string) => normalizar(clavePersonaje(nombre));

const ordinales = [
  "",
  "primer",
  "segund",
  "tercer",
  "cuart",
  "quint",
  "sext",
  "septim",
  "octav",
  "noven",
  "decim",
  "undecim",
  "duodecim",
];
const decenas = [
  "",
  "decim",
  "vigesim",
  "trigesim",
  "cuadragesim",
  "quincuagesim",
  "sexagesim",
  "septuagesim",
  "octogesim",
  "nonagesim",
];
const cardinales = [
  "",
  "uno",
  "dos",
  "tres",
  "cuatro",
  "cinco",
  "seis",
  "siete",
  "ocho",
  "nueve",
  "diez",
];

const valoresRomanos: Record<string, number> = {
  m: 1000,
  d: 500,
  c: 100,
  l: 50,
  x: 10,
  v: 5,
  i: 1,
};

function numeroPalabra(palabra: string) {
  if (palabra === "unico" || palabra === "unica") return 1;
  const cardinal = cardinales.indexOf(palabra);
  if (cardinal > 0) return cardinal;
  const raiz = palabra.replace(/[oa]$/u, "");
  const unidad = ordinales.indexOf(raiz);
  if (unidad > 0) return unidad;
  const decena = decenas.indexOf(raiz);
  if (decena > 0) return decena * 10;
  if (
    /^[ivxlcdm]+$/u.test(palabra) &&
    /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/u.test(palabra)
  ) {
    return [...palabra].reduce((total, letra, index) => {
      const valor = valoresRomanos[letra];
      return total + (valor < (valoresRomanos[palabra[index + 1]] ?? 0) ? -valor : valor);
    }, 0);
  }
  return 0;
}

function numeroSeccion(etiqueta: string) {
  const arabigo = /^([1-9]\d{0,3})(?:\s*\.?\s*[ºª°])?(?=$|[\s.:—–-])/u.exec(etiqueta);
  if (arabigo) return Number(arabigo[1]);
  const [primera, segunda] =
    etiqueta.match(/^[^\s.:—–-]+(?:\s+[^\s.:—–-]+)?/u)?.[0].split(/\s+/u) ?? [];
  if (!primera) return 0;
  const numero = numeroPalabra(primera);
  const decena = decenas.indexOf(primera.replace(/[oa]$/u, ""));
  if (decena > 0 && segunda) {
    const unidad = ordinales.indexOf(segunda.replace(/[oa]$/u, ""));
    if (unidad > 0 && unidad < 10) return numero + unidad;
  }
  if (numero) return numero;
  for (const [index, raiz] of decenas.entries()) {
    if (!index || !primera.startsWith(raiz + "o")) continue;
    const unidad = ordinales.indexOf(primera.slice(raiz.length + 1).replace(/[oa]$/u, ""));
    if (unidad > 0 && unidad < 10) return index * 10 + unidad;
  }
  // En las formas compuestas de 11 a 19 también se usa "decimoprimero".
  return 0;
}

export function detectarDivision(
  texto: string,
): { tipo: "acto" | "escena"; numero: number } | null {
  const titulo = normalizar(texto)
    .replace(/^#{1,6}\s+/u, "")
    .replace(/^\*\*|\*\*$/gu, "");
  const directa = /^(acto|jornada|escena|cuadro|secuencia)\s+(.+)$/u.exec(titulo);
  if (directa) {
    const numero = numeroSeccion(directa[2]);
    return numero
      ? { tipo: /^(?:acto|jornada)$/u.test(directa[1]) ? "acto" : "escena", numero }
      : null;
  }
  const inversa = /^([\p{L}]+(?:\s+[\p{L}]+)?)\s+(acto|jornada|escena|cuadro)(?=$|[.:—–-])/u.exec(
    titulo,
  );
  if (!inversa) return null;
  const numero = numeroSeccion(inversa[1]);
  return numero
    ? { tipo: /^(?:acto|jornada)$/u.test(inversa[2]) ? "acto" : "escena", numero }
    : null;
}

export const transicionDeEscena = /^en la (?:siguiente|proxima|nueva) escena(?=$|[ ,.:])/u;
export const marcaDeVerso = /^(?:#{1,6}\s+)?(?:(?:texto|libreto) en |en )?verso\s*[.:]?$/u;
/** «Personajes», «Personajes: …» o «Personajes (por orden de aparición)». */
export const encabezadoDeReparto =
  /^(?:#{1,6}\s+)?(?:lista de personajes|personajes|reparto(?: de personajes)?|elenco)(?:\s*\([^)]*\))?(?:\s*:\s*([\s\S]*)|\s*)$/iu;

/** Copyright, domicilio postal y apartados numerados de portada/anexo. */
export const marcaEditorialDePortada =
  /^(?:d\.?\s*r\.?(?:\s*[©®])?|c\.?\s*p\.?|apartado\s+postal|^\d{1,3}\.\s+\p{L})/iu;

/** Encabezados y acotaciones tipográficas que no son papeles. */
export const encabezadoEditorial =
  /^(?:gui[oó]n(?:\s+teatral)?|anexo|pr[oó]logo|ep[ií]logo|índice|indice|bibliograf[ií]a|fin(?:\s+de\s+la\s+(?:obra|escena))?|introducci[oó]n|nota|notas|direcci[oó]n|contin[uú]a|gu[ií]a\s+de\s+montaje|queda\s+en\s+segundo\s+plano)(?:\s*[.:])?$/iu;
