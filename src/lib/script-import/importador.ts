/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
// Núcleo de referencia. Cada entrada es un bloque con el orden de lectura resuelto.
import {
  clavePersonaje,
  claveSinAcentos,
  detectarDivision,
  encabezadoDeReparto,
  encabezadoEditorial,
  expandirTratamiento,
  marcaDeVerso,
  marcaEditorialDePortada,
  normalizar as forma,
  transicionDeEscena,
} from "./formatos";
import type { TextoBloque } from "./bloques";
import { dividirRotuloCompartido } from "../script-line-speakers";

const letras = /[\p{L}\p{N}]/u;
const cierres = { "(": ")", "[": "]" };
const comillas = { "«": "»", "“": "”", "‘": "’", '"': '"' };

function tramo(tipo, desde, hasta, etiquetas = []) {
  return { tipo, desde, hasta, etiquetas };
}

function literal(original, fragmento) {
  return original.slice(fragmento.desde, fragmento.hasta);
}

function hastaFinCita(texto, i, fin) {
  const cierre = comillas[texto[i]];
  const pos = texto.indexOf(cierre, i + 1);
  return pos === -1 || pos >= fin ? -1 : pos + 1;
}

function hastaCierre(texto, i, fin) {
  const pila = [cierres[texto[i]]];
  while (++i < fin) {
    const c = texto[i];
    if (comillas[c]) {
      const despues = hastaFinCita(texto, i, fin);
      if (despues < 0) return -1;
      i = despues - 1;
    } else if (cierres[c]) {
      pila.push(cierres[c]);
    } else if (c === ")" || c === "]") {
      if (pila.pop() !== c) return -1;
      if (!pila.length) return i + 1;
    }
  }
  return -1;
}

// Son señales de alta precisión para estos casos de referencia. El vocabulario es ampliable.
function clasificarClausula(texto, indice) {
  const s = forma(texto)
    .replace(/[.!…]+$/u, "")
    .trim();
  if (!s) return { tipo: "revision", etiquetas: [] };
  if (/[.!?¡¿]\s*[\p{L}¡¿]/u.test(s) || /^(?:entra|sale) (?:tu|usted)\b/u.test(s))
    return { tipo: "revision", etiquetas: [] };
  const reglas = [
    [
      /^(?:para (?:lograr|conseguir|evitar|impedir|convencer|persuadir|ocultar|tranquilizar)\p{L}*|(?:objetivo|intencion)\s*:)/u,
      "objetivo",
    ],
    [
      /^(?:con (?:miedo|ternura|rabia|tristeza|alegria|temor|ira)|enojad[oa]\b|furios[oa]\b|nervios[oa]\b|emocion\s*:)/u,
      "emocion",
    ],
    [
      /^(?:en voz (?:baja|alta)|en un susurro|susurrando|a gritos|gritando|en tono\b|con ironia|con sarcasmo|entre dientes|tono\s*:)/u,
      "modo_de_decir",
    ],
    [/^(?:cantando|canta|a capela|al unisono)\b/u, "canto_o_coro"],
    [/^(?:aparte|al publico)\b/u, "aparte"],
    [
      /^(?:desde fuera|fuera de escena|en off|por (?:radio|telefono|altavoz)|voz en off|personaje de telenovela)\b/u,
      "canal",
    ],
    [/^(?:pausa|silencio|breve pausa|hace una pausa|respira(?: hondo)?)\b/u, "pausa"],
    [
      /^(?:sonrie|rie|llora|llorando|mira (?:a|el|la|al)|pone cara|se (?:levanta|sienta|ruboriza|acerca|gira|aleja)|da vueltas|coge |toma (?:su|el|la) |baja la mirada|abre la puerta|cierra la puerta)\b/u,
      "accion",
    ],
    [/^(?:entra|salen?|entran|sale)(?:\s|$)/u, "movimiento"],
    [/^(?:luz|luces|sonido|audio|musica|efecto|sfx|lx)\s*:/u, "senal_tecnica"],
  ];
  const etiquetas = reglas.filter(([patron]) => patron.test(s)).map(([, tipo]) => tipo);
  const destino = /^a (.+)$/iu.exec(texto.trim());
  if ((destino && resolverHablantes(destino[1], indice).length) || /^al oido de .+/u.test(s))
    etiquetas.push("destinatario");
  if (!etiquetas.length) return { tipo: "revision", etiquetas: [] };
  return { tipo: etiquetas.includes("senal_tecnica") ? "tecnica" : "acotacion", etiquetas };
}

function clasificarInciso(texto, esRotulo, indice) {
  const interior = texto.slice(1, -1);
  if (
    !esRotulo &&
    /^(?:mejor (?:dicho|dire)|es decir|o sea|si mal no recuerdo|que yo recuerde)\b/u.test(
      forma(interior),
    )
  )
    return { tipo: "hablado", etiquetas: [] };
  const clausulas = interior.split(/[,;]\s*/u).map((s) => clasificarClausula(s, indice));
  if (
    clausulas.some((p) => p.tipo === "revision") ||
    new Set(clausulas.map((p) => p.tipo)).size > 1
  )
    return { tipo: "revision", etiquetas: [] };
  return {
    tipo: clausulas[0].tipo,
    etiquetas: [...new Set(clausulas.flatMap((p) => p.etiquetas))],
  };
}

function separarIncisos(
  texto,
  desde,
  hasta,
  indice,
  esRotulo = false,
  incisosDudososComoAcotacion = false,
) {
  const partes = [];
  const base = esRotulo ? "revision" : "hablado";
  let inicio = desde;
  for (let i = desde; i < hasta; i++) {
    const c = texto[i];
    if (comillas[c]) {
      const despues = hastaFinCita(texto, i, hasta);
      if (despues >= 0) {
        i = despues - 1;
        continue;
      }
    } else if (!cierres[c] && c !== ")" && c !== "]") continue;
    if (inicio < i && (!esRotulo || texto.slice(inicio, i).trim()))
      partes.push(tramo(base, inicio, i));
    const fin = cierres[c] ? hastaCierre(texto, i, hasta) : -1;
    if (fin < 0) {
      partes.push(tramo("revision", i, hasta));
      return partes;
    }
    const interior = texto.slice(i + 1, fin - 1);
    const aparte = !esRotulo && /^(\s*)(aparte|al público)\s*[:.]\s*(?=\S)/iu.exec(interior);
    if (aparte) {
      const marca = i + 1 + aparte[1].length;
      partes.push(tramo("acotacion", marca, marca + aparte[2].length, ["aparte"]));
      partes.push(
        ...separarIncisos(
          texto,
          i + 1 + aparte[0].length,
          fin - 1,
          indice,
          false,
          incisosDudososComoAcotacion,
        ),
      );
    } else {
      const { tipo, etiquetas } = clasificarInciso(texto.slice(i, fin), esRotulo, indice);
      partes.push(
        tipo === "revision" && incisosDudososComoAcotacion
          ? tramo("acotacion", i, fin, ["otra"])
          : tramo(tipo, i, fin, etiquetas),
      );
    }
    inicio = fin;
    i = fin - 1;
  }
  if (inicio < hasta && (!esRotulo || texto.slice(inicio, hasta).trim()))
    partes.push(tramo(base, inicio, hasta));
  return partes;
}

function indiceDelReparto(reparto) {
  const indice = new Map();
  for (const { id, nombre, alias = [] } of reparto) {
    for (const variante of [nombre, ...alias]) {
      for (const k of [clavePersonaje(variante), "sin acento: " + claveSinAcentos(variante)]) {
        if (!indice.has(k)) indice.set(k, new Set());
        indice.get(k).add(id);
      }
    }
  }
  return indice;
}

function resolverHablantes(nombre, indice) {
  const buscar = (valor) =>
    indice.get(clavePersonaje(valor)) ?? indice.get("sin acento: " + claveSinAcentos(valor));
  const exacto = buscar(nombre);
  if (exacto) return exacto.size === 1 ? [...exacto] : [];
  const nombres = dividirRotuloCompartido(nombre);
  if (nombres.length === 1) return [];
  const ids = nombres.map(buscar);
  if (ids.some((s) => !s || s.size !== 1)) return [];
  return [...new Set(ids.flatMap((s) => [...s]))];
}

function enMayusculas(texto: string) {
  return /\p{Lu}/u.test(texto) && texto === texto.toLocaleUpperCase("es");
}

function leerRotulo(original, indice = new Map()) {
  const finRenglon = original.indexOf("\n");
  const fin = finRenglon < 0 ? original.length : finRenglon;
  function candidato(hasta, inicio, separador) {
    const prefijo = original.slice(0, hasta);
    const marca = prefijo.search(/[[(]/u);
    const nombre = (marca < 0 ? prefijo : prefijo.slice(0, marca)).replace(/\*/gu, "").trim();
    if (!resolverHablantes(nombre, indice).length && !posibleNombre(nombre)) return null;
    if (original.startsWith("**", inicio) && prefijo.trimStart().startsWith("**")) inicio += 2;
    while (inicio < original.length && /\s/u.test(original[inicio])) inicio++;
    return {
      nombre,
      separador,
      inicio,
      marca,
      finMarca: prefijo.replace(/[\s*]+$/u, "").length,
    };
  }

  for (let i = 0; i < Math.min(fin, 150); i++) {
    const valor = original[i];
    if (cierres[valor]) {
      const cierre = hastaCierre(original, i, fin);
      if (cierre < 0) return null;
      i = cierre - 1;
    } else if (valor === ":") {
      return candidato(i, i + 1, "colon");
    } else if (valor === "." && original[i - 1] !== "." && original[i + 1] !== ".") {
      const anterior = original.slice(0, i).replace(/\*/gu, "").trim();
      // «D. Pedro» / «D.ª María»: el punto del tratamiento no cierra el rótulo.
      if (/^d(?:ña|\.?ª)?$/iu.test(anterior) && /^[ \t]+\p{L}{2,}/u.test(original.slice(i + 1)))
        continue;
      const resto = original.slice(i + 1, fin);
      const raya = /^[ \t]*[—–-][ \t]*/u.exec(resto);
      if (raya) return candidato(i, i + 1 + raya[0].length, "raya");
      if (/^(?:[ \t]|\*\*|$)/u.test(resto)) return candidato(i, i + 1, "punto");
    } else if (
      /[—–-]/u.test(valor) &&
      /[ \t]/u.test(original[i - 1] ?? "") &&
      (valor !== "-" || i + 1 === fin || /[ \t]/u.test(original[i + 1]))
    ) {
      return candidato(i, i + 1, "raya");
    }
  }
  const rotulo = candidato(fin, fin, "renglon");
  if (!rotulo) return null;
  const conocido = resolverHablantes(rotulo.nombre, indice).length;
  return conocido || enMayusculas(rotulo.nombre) ? rotulo : null;
}

const tiposCampo = new Map([
  ["intencion dramatica", ["intencion", "escena", "funcion_dramatica"]],
  ["intencion de la escena", ["intencion", "escena", "funcion_dramatica"]],
  ["intencion", ["intencion", "sin_asignar", "intencion"]],
  ["intencion del personaje", ["intencion", "personaje", "objetivo"]],
  ["objetivo de la escena", ["intencion", "escena", "objetivo"]],
  ["objetivo del personaje", ["intencion", "personaje", "objetivo"]],
  ["tactica del personaje", ["intencion", "personaje", "tactica"]],
  ["subtexto", ["intencion", "sin_asignar", "subtexto"]],
  ["tono", ["intencion", "sin_asignar", "modo_de_decir"]],
  ["emocion", ["intencion", "sin_asignar", "emocion"]],
]);
const asuntoTecnico =
  /^(?:audio|sonido|musica|luz|luces|iluminacion|sfx|fx|lx|proyeccion)(?:\s+\d+)?$/u;
const campoEditorial =
  /^(?:personajes|reparto|ficha tecnica|sinopsis|autor(?:a)?|lugar(?: en (?:el )?que (?:transcurre la accion|se desarrolla la obra))?|tiempo|escenografia|vestuario|duracion|titulo)$/u;
const acotacionEscenica =
  /^(?:se (?:abre|cierra|baja|levanta) el tel[oó]n|se (?:apagan|encienden|aten[uú]an) las luces|entra en escena|aparece\b.{0,60}\ben escena|(?:los|las) [\p{L}]+ salen de (?:la|el)|al rato [\p{L}]+ (?:baja|sube|sale|vuelve)|se (?:sienta|levanta|acerca|aleja|gira|arrodilla|queda inm[oó]vil)|se (?:oye|escucha|escuchan|oyen)|aparta la silla|deja (?:una|un|la|el)\s+.+\s+sobre (?:la|el)|cae el tel[oó]n|(?:breve |larga )?(?:pausa|silencio)(?=[.!…]|$)|oscuro(?: total)?(?=[.!…]|$)|(?:sube|baja) la m[uú]sica)\b/u;
function esMovimientoConNombre(texto: string) {
  const movimiento = /^(?:entran?|salen?)\s+(\p{L})/iu.exec(texto);
  return Boolean(movimiento && /\p{Lu}/u.test(movimiento[1]));
}

function esAbreviaturaEditorial(nombre: string) {
  const n = forma(nombre).replace(/\./gu, "");
  return /^(?:d\s*r|c\s*p)$/u.test(n) || /^\p{L}$/u.test(n) || /^\d+$/u.test(n);
}

function posibleNombre(s, enLista = false) {
  if (!s || s.length > 65 || s.split(/\s+/u).length > 6) return false;
  const n = forma(s);
  if (
    detectarDivision(s) ||
    acotacionEscenica.test(n) ||
    esMovimientoConNombre(s) ||
    tiposCampo.has(n) ||
    campoEditorial.test(n) ||
    (!enLista && asuntoTecnico.test(n)) ||
    encabezadoEditorial.test(n) ||
    esAbreviaturaEditorial(s) ||
    marcaEditorialDePortada.test(s.trim())
  )
    return false;
  return s
    .split(/\s+/u)
    .every(
      (p) =>
        /^(?:de|del|la|las|el|los|en|y|e|d\.|d\.?ª\.?|dña\.?)$/iu.test(p) ||
        (enLista ? /^[\p{L}][\p{L}\p{M}.'’-]*$/u : /^\p{Lu}[\p{L}\p{M}.'’-]*$/u).test(p) ||
        /^\d+$/u.test(p),
    );
}

const familiarSingular = /^su (mamá|papá|madre|padre)(?=$|\s)/iu;
const familiarPlural = /^(?:sus|los) (?:papás|padres)$/iu;

function nombresEnLista(texto, fichaIndividual = false) {
  const nombres = [];
  for (const ficha of texto.split(/[;\n]/u)) {
    for (const [indice, campo] of ficha.split(",").entries()) {
      const contenido = campo.trim();
      if (
        indice &&
        /^\p{Ll}[\p{L}\p{M}-]*\s/u.test(contenido) &&
        !familiarSingular.test(contenido) &&
        !/^(?:sus|los) (?:papás|padres)(?=$|\s)/iu.test(contenido)
      )
        break;
      const antesDeDescripcion = contenido.split(/\s+[—–-]\s+|\s+[[(]/u)[0];
      const renglones = fichaIndividual
        ? [antesDeDescripcion]
        : dividirRotuloCompartido(antesDeDescripcion);
      for (const entrada of renglones) {
        const cita = entrada.trim().replace(/[.;]$/u, "");
        const etiqueta = cita.replace(/^(?:[-–—•●*]\s+|\d+[.)]\s+)/u, "");
        if (familiarPlural.test(etiqueta)) {
          nombres.push({ nombre: "Mamá", cita }, { nombre: "Papá", cita });
          continue;
        }
        const familiar = /^su (mamá|papá|madre|padre)$/iu.exec(etiqueta);
        const nombre = familiar
          ? familiar[1][0].toLocaleUpperCase("es") + familiar[1].slice(1)
          : etiqueta;
        if (/^\p{Ll}.*\s/u.test(nombre) || !posibleNombre(nombre, true)) continue;
        nombres.push({ nombre, cita });
      }
    }
  }
  return nombres;
}

const viñeta = /^\s*(?:[-–—•●*]\s+|\d+[.)]\s+)/u;
const esFinLista =
  /^(?:gui[oó]n|fin(?: de la (?:obra|escena)| del (?:acto|cuadro))?|di[aá]logo|acotaciones)\s*[.:]?$/iu;

export function leerRepartoDeclarado(bloques: readonly TextoBloque[]) {
  const entradas: Array<{ nombre: string; cita: string; blockId: string }> = [];
  const ids = new Set<string>();
  function guardar(bloque: TextoBloque, nombres: ReturnType<typeof nombresEnLista>) {
    ids.add(bloque.id);
    for (const entrada of nombres) entradas.push({ ...entrada, blockId: bloque.id });
  }

  for (const [indice, bloque] of bloques.entries()) {
    const cabecera = encabezadoDeReparto.exec(bloque.texto.trim());
    if (!cabecera) continue;
    const enEncabezado = nombresEnLista(cabecera[1] ?? "");
    guardar(bloque, enEncabezado);
    const vistos = new Set(enEncabezado.map(({ nombre }) => clavePersonaje(nombre)));
    for (let i = indice + 1; i < bloques.length; i++) {
      const fila = bloques[i];
      const texto = fila.texto.trim();
      if (detectarDivision(texto) || esFinLista.test(texto) || encabezadoDeReparto.test(texto))
        break;
      const marcada = viñeta.test(texto);
      if (!marcada && (enEncabezado.length || /[:!?¿¡]/u.test(texto))) break;
      const nombres = nombresEnLista(texto, marcada);
      if (!nombres.length || nombres.some(({ nombre }) => vistos.has(clavePersonaje(nombre))))
        break;
      // Con rótulo de reparto se aceptan nombres desnudos y fichas con descripción.
      if (!marcada && !/[,([]|\s[—–-]\s/u.test(texto) && !posibleNombre(texto, true)) break;
      guardar(fila, nombres);
      for (const { nombre } of nombres) vistos.add(clavePersonaje(nombre));
    }
  }

  // Sin encabezado, exigir una lista consecutiva con viñetas o descripciones
  // antes de la primera división explícita.
  if (!ids.size) {
    const limite = bloques.findIndex(({ texto }) => detectarDivision(texto));
    if (limite > 1 && limite <= 20) {
      const candidatas = bloques.slice(0, limite);
      const primera = candidatas.findIndex(
        ({ texto }) => viñeta.test(texto) || /,\s*\p{Ll}[\p{L}]+\s/u.test(texto),
      );
      const lista = primera < 0 ? [] : candidatas.slice(primera);
      if (
        lista.length >= 2 &&
        lista.every(
          ({ texto }) =>
            !/[:!?¿¡]/u.test(texto) &&
            (viñeta.test(texto) || /,\s*\p{Ll}/u.test(texto)) &&
            nombresEnLista(texto).length,
        )
      ) {
        for (const bloque of lista)
          guardar(bloque, nombresEnLista(bloque.texto, viñeta.test(bloque.texto)));
      }
    }
  }
  return { entradas, ids };
}

export const UMBRAL_CONFIANZA = 75;

// Se invoca por obra. La evidencia se conserva para la revisión.
export function proponerReparto(bloques) {
  const porNombre = new Map();
  const declaradosSinAcentos = new Map<string, Set<string>>();
  const reparto = leerRepartoDeclarado(bloques);
  // Rótulos Nombre:/Nombre — repetidos ≥2 veces se admiten aunque el elenco esté declarado.
  const conteoRotuloEscrito = new Map();
  for (const bloque of bloques) {
    if (reparto.ids.has(bloque.id)) continue;
    const rotulo = leerRotulo(bloque.texto);
    if (!rotulo || (rotulo.separador !== "colon" && rotulo.separador !== "raya")) continue;
    if (dividirRotuloCompartido(rotulo.nombre).length > 1) continue;
    const k = clavePersonaje(expandirTratamiento(rotulo.nombre));
    conteoRotuloEscrito.set(k, (conteoRotuloEscrito.get(k) ?? 0) + 1);
  }
  function registrar(nombre, blockId, cita, clase, separador) {
    nombre = expandirTratamiento(nombre);
    let k = clavePersonaje(nombre);
    const sinAcentos = claveSinAcentos(nombre);
    const declarados = declaradosSinAcentos.get(sinAcentos) ?? new Set<string>();
    if (clase === "reparto") {
      declarados.add(k);
      declaradosSinAcentos.set(sinAcentos, declarados);
    } else if (!porNombre.has(k) && declarados.size) {
      if (declarados.size > 1) return;
      k = [...declarados][0];
    } else if (clase !== "reparto" && reparto.entradas.length && !porNombre.has(k)) {
      // Con elenco declarado no se inventan fichas editoriales/ajenas; sí rótulos escritos repetidos.
      if (
        clase !== "rotulo" ||
        (separador !== "colon" && separador !== "raya") ||
        (conteoRotuloEscrito.get(k) ?? 0) < 2
      )
        return;
    }
    if (clase === "rotulo" && !porNombre.has(k) && dividirRotuloCompartido(nombre).length > 1)
      return;
    if (!porNombre.has(k)) porNombre.set(k, { nombre, evidencias: [], separadores: new Set() });
    const propuesta = porNombre.get(k);
    propuesta.evidencias.push({ blockId, cita, clase });
    if (separador) propuesta.separadores.add(separador);
  }
  for (const entrada of reparto.entradas)
    registrar(entrada.nombre, entrada.blockId, entrada.cita, "reparto");

  for (const [indice, bloque] of bloques.entries()) {
    if (reparto.ids.has(bloque.id)) continue;
    const rotulo = leerRotulo(bloque.texto);
    if (
      !rotulo ||
      (rotulo.separador === "punto" && rotulo.nombre !== rotulo.nombre.toLocaleUpperCase("es"))
    )
      continue;
    if (rotulo.separador === "renglon" && rotulo.inicio === bloque.texto.length) {
      const siguiente = bloques[indice + 1];
      if (
        !siguiente ||
        reparto.ids.has(siguiente.id) ||
        detectarDivision(siguiente.texto) ||
        encabezadoDeReparto.test(siguiente.texto)
      )
        continue;
      const rotuloSiguiente = leerRotulo(siguiente.texto);
      if (
        rotuloSiguiente &&
        (rotuloSiguiente.separador === "colon" || rotuloSiguiente.separador === "raya")
      )
        continue;
    }
    registrar(rotulo.nombre, bloque.id, rotulo.nombre, "rotulo", rotulo.separador);
  }
  const independientes = [...porNombre.values()].filter((p) => p.separadores.has("renglon")).length;
  return [...porNombre.values()].map(({ nombre, evidencias, separadores }) => {
    const declarado = evidencias.some((e) => e.clase === "reparto");
    const repetido = new Set(evidencias.map((e) => e.blockId)).size > 1;
    const escrito = separadores.has("colon") || separadores.has("raya");
    let confianza = 60;
    if (declarado) confianza = 98;
    else if (repetido) confianza = 93;
    else if (escrito) confianza = reparto.entradas.length ? 80 : 89;
    else if (
      !reparto.entradas.length &&
      separadores.has("punto") &&
      nombre === nombre.toLocaleUpperCase("es")
    )
      confianza = 80;
    else if (separadores.has("renglon") && independientes > 1)
      confianza = reparto.entradas.length ? 72 : 84;
    return {
      nombre,
      evidencias,
      apoyo: declarado ? "declarado" : repetido ? "rotulo_repetido" : "rotulo_aislado",
      confianza,
    };
  });
}

export function analizarBloque(original, opciones) {
  const reparto = (opciones && opciones.reparto) || [];
  const continuacionDe = (opciones && opciones.continuacionDe) || [];
  const incisosDudososComoAcotacion = opciones?.incisosDudososComoAcotacion ?? false;
  const indice = indiceDelReparto(reparto);
  const bloque = (clase, fragmentos, hablantes, datos) => ({
    original,
    clase,
    hablantes: hablantes || [],
    fragmentos,
    ...(datos || {}),
  });
  const todo = (tipo, etiqueta) => [tramo(tipo, 0, original.length, etiqueta ? [etiqueta] : [])];
  if (!original.trim()) return bloque("metadato", todo("metadato"));
  const encabezado = forma(original).replace(/^#{1,6}\s+/u, "");
  const lineaUnica = !/[\r\n]/u.test(original.trim());
  const campo = /^([^:\r\n]{1,55}):[ \t]*/u.exec(original);
  const nombreCampo = campo && forma(campo[1]);
  if (campo && tiposCampo.has(nombreCampo)) {
    const [, ambito, faceta] = tiposCampo.get(nombreCampo);
    return bloque(
      "intencion",
      [tramo("intencion", campo[0].length, original.length, [faceta])],
      [],
      { ambito, origen: "explicita" },
    );
  }
  if (campo && asuntoTecnico.test(nombreCampo) && !resolverHablantes(campo[1], indice).length)
    return bloque("tecnica", todo("tecnica", "senal_tecnica"));
  if (campo && campoEditorial.test(nombreCampo))
    return bloque("metadato", todo("metadato", nombreCampo));
  if (
    encabezadoDeReparto.test(original.trim()) ||
    (lineaUnica && (esFinLista.test(encabezado) || marcaDeVerso.test(encabezado)))
  )
    return bloque("metadato", todo("metadato"));
  if (
    lineaUnica &&
    (encabezadoEditorial.test(encabezado) || marcaEditorialDePortada.test(original.trim()))
  )
    return bloque("metadato", todo("metadato"));
  const division = lineaUnica && detectarDivision(original);
  if (division) return bloque("estructura", todo("estructura"), [], { division });
  if (transicionDeEscena.test(encabezado)) return bloque("transicion", todo("estructura"));

  const rotulo = leerRotulo(original, indice);
  const hablantes = rotulo ? resolverHablantes(rotulo.nombre, indice) : [];
  if (
    rotulo &&
    !hablantes.length &&
    (encabezadoEditorial.test(forma(rotulo.nombre)) || esAbreviaturaEditorial(rotulo.nombre))
  )
    return bloque("metadato", todo("metadato"));
  if (rotulo && hablantes.length) {
    const marcas =
      rotulo.marca < 0
        ? []
        : separarIncisos(
            original,
            rotulo.marca,
            rotulo.finMarca,
            indice,
            true,
            incisosDudososComoAcotacion,
          );
    const datos = { separador: rotulo.separador };
    if (rotulo.separador === "renglon" && lineaUnica && !marcas.length)
      return bloque("rotulo", todo("rotulo"), hablantes, datos);
    return bloque(
      "turno",
      [
        ...marcas,
        ...separarIncisos(
          original,
          rotulo.inicio,
          original.length,
          indice,
          false,
          incisosDudososComoAcotacion,
        ),
      ],
      hablantes,
      datos,
    );
  }
  const sinEspacios = original.trim();
  if (/^[[(]/u.test(sinEspacios)) {
    const desde = original.indexOf(sinEspacios);
    const partes = separarIncisos(
      original,
      desde,
      desde + sinEspacios.length,
      indice,
      false,
      incisosDudososComoAcotacion,
    );
    const resto = partes
      .filter((p) => p.tipo === "hablado")
      .map((p) => literal(original, p))
      .join("");
    if (
      !letras.test(resto) &&
      partes.some((p) => p.tipo === "acotacion" || p.tipo === "tecnica") &&
      !partes.some((p) => p.tipo === "revision")
    )
      return bloque(
        "acotacion",
        partes.filter((p) => p.tipo !== "hablado"),
      );
  }
  if (acotacionEscenica.test(encabezado) || esMovimientoConNombre(sinEspacios))
    return bloque("acotacion", todo("acotacion", "escena"), [], { escenica: true });
  if (rotulo || /^[ \t]*[—–]/u.test(original))
    return bloque("revision", todo("revision"), [], {
      rotuloDesconocido: true,
      rotuloEnMayusculas: Boolean(rotulo && enMayusculas(rotulo.nombre)),
      separador: rotulo?.separador,
    });
  // El llamador solo pasa una continuación cuando el maquetado y el contexto la confirman.
  const idsConocidos = new Set(reparto.map((p) => p.id));
  if (continuacionDe.length && continuacionDe.every((id) => idsConocidos.has(id)))
    return bloque(
      "turno",
      separarIncisos(original, 0, original.length, indice, false, incisosDudososComoAcotacion),
      [...new Set(continuacionDe)],
    );
  return bloque("revision", todo("revision"));
}
