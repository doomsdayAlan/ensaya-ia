/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
// Núcleo de referencia. Cada entrada es un bloque con el orden de lectura resuelto.
const clave = (s) => s.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("es");
const forma = (s) => clave(s).normalize("NFD").replace(/\p{M}/gu, "");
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
    [/^(?:con (?:miedo|ternura|rabia|tristeza|alegria|temor|ira)|emocion\s*:)/u, "emocion"],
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
  if ((destino && indice.has(clave(destino[1]))) || /^al oido de .+/u.test(s))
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
  for (const { id, nombre, alias = [] } of reparto)
    for (const variante of [nombre, ...alias]) {
      const k = clave(variante);
      if (!indice.has(k)) indice.set(k, new Set());
      indice.get(k).add(id);
    }
  return indice;
}

function resolverHablantes(nombre, indice) {
  const exacto = indice.get(clave(nombre));
  if (exacto) return exacto.size === 1 ? [...exacto] : [];
  const nombres = nombre.split(/\s+(?:y|e)\s+/iu);
  if (nombres.length === 1) return [];
  const ids = nombres.map((n) => indice.get(clave(n)));
  if (ids.some((s) => !s || s.size !== 1)) return [];
  return [...new Set(ids.flatMap((s) => [...s]))];
}

function interpretarRotulo(original, indice, incisosDudososComoAcotacion) {
  // Conservar índices incluso con negritas Markdown y con indicaciones antes de ":".
  const r =
    /^([^\n\r:–—]{1,145}?)(?:[ \t]*:\s*|\.\s*[—–-]\s*|[ \t]+[—–-][ \t]+|\.[ \t]+|\.[ \t]*(?=\r?\n)|[ \t]*\r?\n)/u.exec(
      original,
    );
  if (!r) return null;
  const prefijo = r[1];
  const i = prefijo.search(/[[(]/u);
  const nombre = (i < 0 ? prefijo : prefijo.slice(0, i)).replace(/\*/gu, "").trim();
  const hablantes = resolverHablantes(nombre, indice);
  if (!hablantes.length) return null;
  const hasta = prefijo.replace(/[\s*]+$/u, "").length;
  let inicio = r[0].length;
  if (original.startsWith("**", inicio) && prefijo.trimStart().startsWith("**")) inicio += 2;
  return {
    hablantes,
    inicio,
    marcas:
      i < 0 ? [] : separarIncisos(original, i, hasta, indice, true, incisosDudososComoAcotacion),
  };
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
const division =
  /^(?:(?:acto|escena|cuadro|jornada|secuencia)\s+(?:\d+|[ivxlcdm]+|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|unic[oa])|(?:primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa])\s+(?:acto|escena|jornada|cuadro))(?=$|[\s.:—–-])/u;
const transicionDeEscena = /^en la (?:siguiente|proxima|nueva) escena(?=$|[ ,.:])/u;
const acotacionEscenica =
  /^(?:se (?:abre|cierra) el telon|se apagan las luces|entra en escena|aparece\b.{0,60}\ben escena|(?:los|las) [\p{L}]+ salen de (?:la|el)|al rato [\p{L}]+ (?:baja|sube|sale|vuelve))\b/u;

function posibleNombre(s, enLista = false) {
  if (!s || s.length > 65 || s.split(/\s+/u).length > 6) return false;
  const n = forma(s);
  if (
    division.test(n) ||
    tiposCampo.has(n) ||
    campoEditorial.test(n) ||
    asuntoTecnico.test(n) ||
    /^(?:nota|notas|direccion|continua|fin|guion|prologo|epilogo|introduccion|guia de montaje)$/u.test(
      n,
    )
  )
    return false;
  return s
    .split(/\s+/u)
    .every(
      (p) =>
        /^(?:de|del|la|las|el|los|en)$/iu.test(p) ||
        (enLista ? /^[\p{L}][\p{L}\p{M}.'’-]*$/u : /^\p{Lu}[\p{L}\p{M}.'’-]*$/u).test(p) ||
        /^\d+$/u.test(p),
    );
}

// Se invoca por obra. Las propuestas llevan evidencia para revisión; la aplicación asigna los IDs.
export function proponerReparto(bloques) {
  const porNombre = new Map();
  function registrar(nombre, blockId, cita, clase) {
    if (!posibleNombre(nombre, clase === "reparto")) return;
    const k = clave(nombre);
    if (!porNombre.has(k)) porNombre.set(k, { nombre, evidencias: [] });
    porNombre.get(k).evidencias.push({ blockId, cita, clase });
  }
  function registrarLista(texto, id) {
    for (const entrada of texto.split(/[,;\n]|\s+(?:y|e)\s+/iu)) {
      const cita = entrada.trim().replace(/[.;]$/u, "");
      const etiqueta = cita
        .replace(/^(?:[-•●*]\s*)/u, "")
        .split(/\s+[—–-]\s+/u)[0]
        .trim();
      const familiar = /^su (mamá|papá|madre|padre)$/iu.exec(etiqueta);
      const nombre = familiar
        ? familiar[1][0].toLocaleUpperCase("es") + familiar[1].slice(1)
        : etiqueta;
      registrar(nombre, id, cita, "reparto");
    }
  }

  for (const [indice, bloque] of bloques.entries()) {
    const { id, texto } = bloque;
    const lista = /^\s*(?:personajes|reparto)\s*:\s*([\s\S]*)$/iu.exec(texto);
    if (lista) {
      registrarLista(lista[1], id);
      for (const renglon of bloques.slice(indice + 1)) {
        if (!/^\s*[-●•*]\s+\S/u.test(renglon.texto)) break;
        registrarLista(renglon.texto, renglon.id);
      }
      continue;
    }
    const primera = texto.trim().split(/\r?\n/u)[0].trim();
    const etiqueta = /^([^:–—\n]{1,80}?)(?:[ \t]*:|\.[ \t]*[—–-]|[ \t]+[—–][ \t]+)/u.exec(primera);
    const literal = (etiqueta ? etiqueta[1] : primera).replace(/\*/gu, "").split(/[[(]/u)[0].trim();
    const mayusculasConParlamento =
      primera !== texto.trim() && literal === literal.toLocaleUpperCase("es");
    if (etiqueta || mayusculasConParlamento) registrar(literal, id, literal, "rotulo");
  }
  return [...porNombre.values()].map((p) => ({
    ...p,
    apoyo: p.evidencias.some((e) => e.clase === "reparto")
      ? "declarado"
      : new Set(p.evidencias.map((e) => e.blockId)).size > 1
        ? "rotulo_repetido"
        : "rotulo_aislado",
  }));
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
  if (campo && asuntoTecnico.test(nombreCampo))
    return bloque("tecnica", todo("tecnica", "senal_tecnica"));
  if (campo && campoEditorial.test(nombreCampo))
    return bloque("metadato", todo("metadato", nombreCampo));
  if (lineaUnica && /^(?:gui[oó]n|fin(?: de la obra)?)\s*[.:]?$/u.test(encabezado))
    return bloque("metadato", todo("metadato"));
  if (lineaUnica && division.test(encabezado)) return bloque("estructura", todo("estructura"));
  if (transicionDeEscena.test(encabezado)) return bloque("transicion", todo("estructura"));

  const rotulo = interpretarRotulo(original, indice, incisosDudososComoAcotacion);
  if (rotulo)
    return bloque(
      "turno",
      [
        ...rotulo.marcas,
        ...separarIncisos(
          original,
          rotulo.inicio,
          original.length,
          indice,
          false,
          incisosDudososComoAcotacion,
        ),
      ],
      rotulo.hablantes,
    );
  if (lineaUnica && resolverHablantes(original.trim(), indice).length)
    return bloque("rotulo", todo("rotulo"), resolverHablantes(original.trim(), indice));
  // Un nombre desconocido o ambiguo no hereda la voz del turno anterior.
  if (campo || /^[ \t]*[—–]/u.test(original)) return bloque("revision", todo("revision"));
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
  if (acotacionEscenica.test(encabezado))
    return bloque("acotacion", todo("acotacion", "escena"), [], { escenica: true });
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
