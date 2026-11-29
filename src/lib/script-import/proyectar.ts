import { createCastAssigner } from "@/lib/azure-voices";
import { consolidateScriptLines } from "@/lib/consolidate-script-lines";
import type {
  CharacterRecord,
  SceneRecord,
  ScriptImportDraft,
  ScriptLineWithCharacter,
  ScriptRecord,
  ScriptSetup,
} from "@/lib/rehearsal-data";
import { catalogActorType } from "@/lib/session-cast";
import { idsDeHablantes } from "@/lib/script-line-speakers";
import {
  analizarBloque,
  leerRepartoDeclarado,
  proponerReparto,
  UMBRAL_CONFIANZA,
} from "@/lib/script-import/importador";
import { marcaDeVerso, normalizar } from "@/lib/script-import/formatos";
import { prepararEnsayo } from "@/lib/script-import/ensayo";
import { bloquesDesdeTexto, type TextoBloque } from "@/lib/script-import/bloques";

type BloqueAnalizado = ReturnType<typeof analizarBloque>;
type Reparto = Array<{ id: string; nombre: string }>;

function actualizarDelimitadores(texto: string, pila: string[]) {
  const cierres: Record<string, string> = { "(": ")", "[": "]", "«": "»", "“": "”", '"': '"' };
  for (const letra of texto) {
    const pendiente = pila.at(-1);
    if (letra === pendiente) pila.pop();
    else if (pendiente !== "»" && pendiente !== "”" && pendiente !== '"' && cierres[letra])
      pila.push(cierres[letra]);
  }
}

/** Agrupa renglones antes de proyectar voz, incluso si una acotación cruza página. */
function* analizarBloques(
  bloques: TextoBloque[],
  reparto: Reparto,
  idsDelReparto: Set<string>,
): Generator<BloqueAnalizado> {
  const opciones = { reparto, incisosDudososComoAcotacion: true };
  let anterior: BloqueAnalizado | null = null;
  let renglones: string[] = [];
  let delimitadores: string[] = [];
  function emitir() {
    return renglones.length === 1 ? anterior : analizarBloque(renglones.join("\n"), opciones);
  }

  for (const bloque of bloques) {
    if (idsDelReparto.has(bloque.id)) continue;
    const actual = analizarBloque(bloque.texto, opciones);
    if (anterior) {
      const turno = anterior.clase === "turno" || anterior.clase === "rotulo";
      const division = actual.clase === "estructura" || actual.clase === "transicion";
      const marca = actual.separador;
      const rotuloNuevo =
        actual.clase === "turno" ||
        actual.clase === "rotulo" ||
        (actual.rotuloDesconocido &&
          (marca === "colon" ||
            marca === "raya" ||
            actual.rotuloEnMayusculas ||
            (!marca && /^[—–]/u.test(bloque.texto)) ||
            bloque.inicioParrafo));
      const multilinea = delimitadores.length > 0 && !division && !rotuloNuevo;
      const adjuntable =
        (actual.clase === "revision" && !rotuloNuevo) ||
        (turno && actual.clase === "acotacion" && !actual.escenica);
      const ultimo = renglones[renglones.length - 1];
      const sigueTurno =
        anterior.clase === "rotulo" || (turno && !/[.!?…]["'”’»)\]]*$/u.test(ultimo));
      if (
        multilinea ||
        (anterior.clase !== "estructura" && adjuntable && (!bloque.inicioParrafo || sigueTurno))
      ) {
        renglones.push(bloque.texto);
        actualizarDelimitadores(bloque.texto, delimitadores);
        continue;
      }
      yield emitir();
    }
    anterior = actual;
    renglones = [bloque.texto];
    delimitadores = [];
    actualizarDelimitadores(bloque.texto, delimitadores);
  }
  if (anterior) yield emitir();
}

function renglonesHablados(analizado: BloqueAnalizado): string[] {
  return analizado.fragmentos
    .filter((fragmento: { tipo: string }) => fragmento.tipo === "hablado")
    .map((fragmento: { desde: number; hasta: number }) =>
      analizado.original.slice(fragmento.desde, fragmento.hasta),
    )
    .join(" ")
    .split("\n")
    .map((texto: string) => texto.trim())
    .filter((texto: string) => /[\p{L}\p{N}]/u.test(texto));
}

function pareceVerso(renglones: string[]) {
  if (
    renglones.length < 2 ||
    renglones.some(
      (linea) => linea.length > 62 || linea.split(/\s+/u).length > 10 || /[-\u00ad]$/u.test(linea),
    )
  )
    return false;
  const interiores = renglones.slice(0, -1);
  const finales = renglones.map(
    (linea) => normalizar(linea).match(/\p{L}+(?=[\p{P}\s]*$)/u)?.[0] ?? "",
  );
  const cortesDeProsa = interiores.filter((linea) =>
    /(?:^|\s)(?:el|la|los|las|un|una|de|del|por|con|que|y|o)$/iu.test(linea),
  ).length;
  if (cortesDeProsa) return false;
  const conPausa = interiores.filter((linea) => /[.,;:!?…]$/u.test(linea)).length;
  if (renglones.length >= 3 && conPausa >= Math.ceil(interiores.length * 0.6)) return true;

  // La anchura de una columna por sí sola se parece demasiado a una tirada en verso.
  const terminaciones = new Map<string, string>();
  for (const palabra of finales) {
    if (palabra.length < 4) continue;
    const rima = palabra.slice(-3);
    const primera = terminaciones.get(rima);
    if (primera && primera !== palabra) return true;
    terminaciones.set(rima, palabra);
  }
  return false;
}

function textoCorrido(texto: string) {
  return texto
    .replace(/\s+/gu, " ")
    .replace(/\s+([.,;:!?])/gu, "$1")
    .trim();
}

function duracionLinea(text: string) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(3, Math.min(12, Math.round(words / 2.4)));
}

function unirAcotaciones(
  bloque: {
    original: string;
    fragmentos: Array<{ tipo: string; desde: number; hasta: number }>;
  },
  pendientes: string[],
): string | null {
  const delTurno = bloque.fragmentos
    .filter((f: { tipo: string }) => f.tipo === "acotacion" || f.tipo === "tecnica")
    .map((f: { desde: number; hasta: number }) =>
      textoCorrido(bloque.original.slice(f.desde, f.hasta)),
    )
    .filter(Boolean)
    .map((texto: string) => {
      if (
        (texto.startsWith("(") && texto.endsWith(")")) ||
        (texto.startsWith("[") && texto.endsWith("]"))
      ) {
        return texto.slice(1, -1).trim();
      }
      return texto;
    });
  const partes = [...pendientes, ...delTurno].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
}

/**
 * Analiza en local con el nuevo núcleo y proyecta a ScriptSetup.
 * line.text = solo palabras habladas; cue = acotaciones (compatibilidad Ritmo/UI).
 */
export function buildScriptSetupFromImportador(
  draft: ScriptImportDraft,
  userId: string,
  bloquesEntrada?: TextoBloque[],
): ScriptSetup {
  const now = new Date().toISOString();
  const scriptId = `local-script-${crypto.randomUUID()}`;
  const bloques = bloquesEntrada?.length ? bloquesEntrada : bloquesDesdeTexto(draft.rawText);
  const propuestas = proponerReparto(bloques).filter((p) => p.confianza >= UMBRAL_CONFIANZA);
  const assignVoice = createCastAssigner();

  const characters: CharacterRecord[] = propuestas.map((p, index) => ({
    id: `local-char-${crypto.randomUUID()}`,
    script_id: scriptId,
    name: p.nombre,
    role: null,
    actor_type: catalogActorType("ai"),
    voice: assignVoice(p.nombre),
    base_emotion: "Neutral",
    sort_order: index + 1,
    created_at: now,
  }));
  const reparto = characters.map((c) => ({
    id: c.id,
    nombre: c.name,
    alias: [] as string[],
  }));
  const byId = new Map(characters.map((c) => [c.id, c]));
  const confianzaPorId = new Map(characters.map((c, i) => [c.id, propuestas[i].confianza]));
  const { ids: idsDelReparto } = leerRepartoDeclarado(bloques);
  const versoExplicito =
    /\bverso\b/iu.test(draft.genre ?? "") ||
    bloques.some(({ texto }) => marcaDeVerso.test(normalizar(texto)));

  const script: ScriptRecord = {
    id: scriptId,
    user_id: userId,
    title: draft.title.trim() || "Libreto importado",
    author: draft.author?.trim() || null,
    genre: draft.genre?.trim() || "Importado",
    act_count: 1,
    description: draft.description?.trim() || "Importado con el analizador local de libretos.",
    is_favorite: false,
    is_active: false,
    is_public: false,
    created_at: now,
    updated_at: now,
    raw_text: draft.rawText,
    source_type: "imported",
    imported_at: now,
    deleted_at: null,
  };

  const scenes: SceneRecord[] = [];
  const lines: ScriptLineWithCharacter[] = [];
  const revisionImportacion: NonNullable<ScriptSetup["revisionImportacion"]> = [];
  const contexto: { escena: SceneRecord | null; acto: { numero: number; titulo: string } | null } =
    {
      escena: null,
      acto: null,
    };
  /** Acotaciones aplazadas: characterId null = escénica/técnica sin hablante. */
  let pendingCues: Array<{ characterId: string | null; texto: string }> = [];
  let pendingLocation: string | null = null;
  const actKeys = new Set<number>();

  function guardarAcotacionesFinales() {
    const scene = contexto.escena;
    if (!scene || !pendingCues.length) return;
    scene.description = [scene.description, ...pendingCues.map((p) => p.texto)]
      .filter(Boolean)
      .join(" · ");
    pendingCues = [];
  }

  function ultimaLineaHabladaDelPersonaje(sceneId: string, characterId: string) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (line.scene_id === sceneId && line.character_id === characterId && line.text.trim()) {
        return line;
      }
    }
    return null;
  }

  function tomarPendientesPara(characterId: string) {
    const aplicables: string[] = [];
    const restantes: typeof pendingCues = [];
    for (const pendiente of pendingCues) {
      if (!pendiente.characterId || pendiente.characterId === characterId) {
        aplicables.push(pendiente.texto);
      } else {
        restantes.push(pendiente);
      }
    }
    pendingCues = restantes;
    return aplicables;
  }

  function nuevaEscena(titulo = "Escena " + (scenes.length + 1)) {
    guardarAcotacionesFinales();
    const scene: SceneRecord = {
      id: `local-scene-${crypto.randomUUID()}`,
      script_id: scriptId,
      title: titulo,
      location: pendingLocation,
      description: contexto.acto?.titulo ?? "Escena detectada al importar el libreto.",
      sort_order: scenes.length + 1,
      created_at: now,
    };
    scenes.push(scene);
    contexto.escena = scene;
    pendingLocation = null;
    return scene;
  }

  function ensureScene() {
    return contexto.escena ?? nuevaEscena();
  }

  for (const analizado of analizarBloques(bloques, reparto, idsDelReparto)) {
    const texto = textoCorrido(analizado.original);
    switch (analizado.clase) {
      case "estructura": {
        const titulo = texto.replace(/^#{1,6}\s+/u, "");
        const { tipo, numero } = analizado.division;
        if (tipo === "acto") {
          actKeys.add(numero);
          if (numero !== contexto.acto?.numero) {
            if (!contexto.escena && pendingCues.length && contexto.acto) ensureScene();
            guardarAcotacionesFinales();
            contexto.escena = null;
            contexto.acto = { numero, titulo };
          }
        } else {
          nuevaEscena(titulo);
        }
        break;
      }
      case "transicion": {
        const scene = nuevaEscena();
        scene.description = [contexto.acto?.titulo, texto].filter(Boolean).join(" · ");
        scene.location =
          texto.match(/\b(?:está[n]?|transcurre|ocurre) en ([^.!?]+)/iu)?.[1].trim() ?? null;
        break;
      }
      case "metadato": {
        const lugar = texto.match(/^lugar\b[^:]*:\s*(.*)$/iu)?.[1].replace(/\.$/u, "");
        if (lugar) {
          const scene = contexto.escena;
          if (scene) scene.location = lugar;
          else pendingLocation = lugar;
        }
        break;
      }
      case "intencion": {
        const scene = ensureScene();
        scene.description = [scene.description, texto].filter(Boolean).join(" ");
        break;
      }
      case "tecnica":
      case "acotacion": {
        const cue = unirAcotaciones(analizado, []);
        if (cue) pendingCues.push({ characterId: null, texto: cue });
        break;
      }
      case "turno": {
        const renglones = renglonesHablados(analizado);
        const conservarSaltos = versoExplicito || pareceVerso(renglones);
        const preparado = prepararEnsayo(analizado, {
          mostrarAcotaciones: false,
          conservarSaltos,
          recomponerCortes: true,
        });
        const hablantes: string[] = analizado.hablantes;
        const character = byId.get(hablantes[0]);
        if (preparado.requiereRevision || !character) {
          revisionImportacion.push({
            texto: analizado.original,
            confianza: preparado.requiereRevision ? 35 : 60,
            motivo: preparado.requiereRevision ? "acotacion_incompleta" : "hablante_dudoso",
          });
          break;
        }
        const scene = ensureScene();
        if (!preparado.textoHablado) {
          const cueSolo = unirAcotaciones(analizado, []);
          if (cueSolo) {
            const previa = ultimaLineaHabladaDelPersonaje(scene.id, character.id);
            if (previa) {
              previa.cue = [previa.cue, cueSolo].filter(Boolean).join(" · ");
            } else {
              pendingCues.push({ characterId: character.id, texto: cueSolo });
            }
          }
          break;
        }
        const cue = unirAcotaciones(analizado, tomarPendientesPara(character.id));
        lines.push({
          id: `local-line-${crypto.randomUUID()}`,
          scene_id: scene.id,
          character_id: character.id,
          ...(hablantes.length > 1 ? { speaker_ids: hablantes } : {}),
          line_order: lines.length + 1,
          text: preparado.textoHablado,
          confianza: Math.min(...hablantes.map((id) => confianzaPorId.get(id) ?? UMBRAL_CONFIANZA)),
          cue,
          duration_seconds: duracionLinea(preparado.textoHablado),
          created_at: now,
          character,
        });
        break;
      }
      case "rotulo":
      case "revision":
        revisionImportacion.push({
          texto: analizado.original,
          confianza: analizado.rotuloDesconocido || analizado.clase === "rotulo" ? 60 : 25,
          motivo:
            analizado.rotuloDesconocido || analizado.clase === "rotulo"
              ? "hablante_dudoso"
              : "sin_atribucion",
        });
        break;
    }
  }

  if (!scenes.length || pendingCues.length) ensureScene();
  guardarAcotacionesFinales();

  // Personajes que no hablaron ni estaban declarados: se mantienen si hay líneas con su id.
  const usedIds = new Set(lines.flatMap(idsDeHablantes));
  const declared = new Set(
    propuestas
      .filter((p) => p.apoyo === "declarado" || p.apoyo === "rotulo_repetido")
      .map((p) => p.nombre),
  );
  const keptCharacters = characters
    .filter((c) => usedIds.has(c.id) || declared.has(c.name))
    .map((c, index) => ({ ...c, sort_order: index + 1 }));

  script.act_count = Math.max(1, actKeys.size || 1);
  script.description = [
    draft.description?.trim(),
    `${scenes.length} escena${scenes.length === 1 ? "" : "s"} y ${keptCharacters.length} personaje${keptCharacters.length === 1 ? "" : "s"} detectados.`,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    script,
    scenes,
    scene: scenes[0] ?? null,
    characters: keptCharacters,
    lines: consolidateScriptLines(lines),
    fragmentosPorRevisar: revisionImportacion.map(({ texto }) => texto),
    revisionImportacion,
  };
}
