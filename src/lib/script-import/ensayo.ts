/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
const conocidos = new Set([
  "hablado",
  "acotacion",
  "tecnica",
  "intencion",
  "estructura",
  "metadato",
  "rotulo",
  "revision",
]);
const palabra = /[\p{L}\p{N}]/u;

function normalizarFrase(texto) {
  return texto
    .replace(/\s+/gu, " ")
    .replace(/([.…!?])\s+\.(?=\s|$)/gu, "$1")
    .replace(/\s+([,.:;!?…)\]])/gu, "$1")
    .replace(/([¿¡(«])\s+/gu, "$1")
    .trim();
}

function unir(piezas, opciones) {
  const texto = piezas.join(" ");
  if (opciones?.conservarSaltos) {
    return texto
      .split(/\r?\n/u)
      .map(normalizarFrase)
      .filter((renglon) => palabra.test(renglon))
      .join("\n");
  }
  const resuelto = opciones?.recomponerCortes
    ? texto.replace(
        /([\p{L}\p{M}]+)([-\u00ad])[ \t]*\r?\n[ \t]*(?=\p{Ll})/gu,
        (_, anterior, guion) => {
          const compuesto =
            /^(?:te[oó]ric[oa]|f[ií]sic[oa]|hist[oó]ric[oa]|art[ií]stic[oa]|jur[ií]dic[oa]|pol[ií]tic[oa]|t[eé]cnic[oa]|cient[ií]fic[oa])$/iu.test(
              anterior,
            );
          return anterior + (compuesto && guion === "-" ? "-" : "");
        },
      )
    : texto;
  return normalizarFrase(resuelto);
}

function validarFragmentos(bloque) {
  let ultimoFin = 0;
  for (const f of bloque.fragmentos) {
    if (
      !conocidos.has(f.tipo) ||
      !Number.isInteger(f.desde) ||
      !Number.isInteger(f.hasta) ||
      f.desde < ultimoFin ||
      f.hasta < f.desde ||
      f.hasta > bloque.original.length
    )
      return false;
    ultimoFin = f.hasta;
  }
  return true;
}

function indicacionLegible(texto) {
  const s = texto.trim();
  const par = (s.startsWith("(") && s.endsWith(")")) || (s.startsWith("[") && s.endsWith("]"));
  return par ? s.slice(1, -1).trim() : s;
}

export function prepararEnsayo(bloque, opciones) {
  const mostrarAcotaciones = Boolean(opciones && opciones.mostrarAcotaciones);
  const narrarAcotaciones = Boolean(opciones && opciones.narrarAcotaciones);
  const personajeUsuario =
    opciones && Object.prototype.hasOwnProperty.call(opciones, "personajeUsuario")
      ? opciones.personajeUsuario
      : null;
  const pendientes =
    !validarFragmentos(bloque) ||
    bloque.clase === "revision" ||
    bloque.fragmentos.some((f) => f.tipo === "revision") ||
    (bloque.clase === "turno" && !bloque.hablantes.length);
  /** @type {{ textoHablado: string, referenciaMemoria: string, eventos: any[], vista: any[], anotacionesVisibles: any[], requiereRevision: boolean }} */
  const salida = {
    textoHablado: "",
    referenciaMemoria: "",
    eventos: [],
    vista: [],
    anotacionesVisibles: [],
    requiereRevision: pendientes,
  };
  if (pendientes) return salida;
  const partes = bloque.fragmentos.map((f) => ({
    ...f,
    texto: bloque.original.slice(f.desde, f.hasta),
  }));
  if (mostrarAcotaciones)
    salida.anotacionesVisibles = partes.filter(
      (f) => f.tipo === "acotacion" || f.tipo === "tecnica",
    );
  salida.vista = partes.filter(
    (f) =>
      f.tipo === "hablado" ||
      (mostrarAcotaciones && (f.tipo === "acotacion" || f.tipo === "tecnica")),
  );
  const direcciones = partes.filter((f) => f.tipo === "acotacion");
  const guia = (f) => ({ canal: "guia", texto: indicacionLegible(f.texto) });
  if (bloque.clase !== "turno") {
    if (narrarAcotaciones) salida.eventos = direcciones.map(guia);
    return salida;
  }
  const hablado = unir(
    partes.filter((f) => f.tipo === "hablado").map((f) => f.texto),
    opciones,
  );
  if (palabra.test(hablado)) salida.textoHablado = hablado;
  if (personajeUsuario !== null && bloque.hablantes.includes(personajeUsuario)) {
    if (narrarAcotaciones) salida.eventos = direcciones.map(guia);
    if (salida.textoHablado) {
      salida.referenciaMemoria = salida.textoHablado;
      salida.eventos.push({ canal: "microfono", referencia: salida.referenciaMemoria });
    }
    return salida;
  }
  if (!narrarAcotaciones || !direcciones.length) {
    if (salida.textoHablado)
      salida.eventos.push({
        canal: "personaje",
        hablantes: bloque.hablantes,
        texto: salida.textoHablado,
      });
    return salida;
  }
  let acumulado = [];
  function emitirVoz() {
    const texto = unir(acumulado, opciones);
    if (palabra.test(texto))
      salida.eventos.push({ canal: "personaje", hablantes: bloque.hablantes, texto });
    acumulado = [];
  }
  for (const parte of partes) {
    if (parte.tipo === "hablado") acumulado.push(parte.texto);
    if (parte.tipo === "acotacion") {
      emitirVoz();
      salida.eventos.push(guia(parte));
    }
  }
  emitirVoz();
  return salida;
}
