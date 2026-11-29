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
import { analizarBloque, proponerReparto } from "@/lib/script-import/importador";
import { prepararEnsayo } from "@/lib/script-import/ensayo";
import { bloquesDesdeTexto, type TextoBloque } from "@/lib/script-import/bloques";

type BloqueAnalizado = ReturnType<typeof analizarBloque>;

/** Primero reúne los renglones de cada intervención y después separa los incisos. */
function* analizarBloques(
  bloques: TextoBloque[],
  reparto: Array<{ id: string; nombre: string }>,
): Generator<BloqueAnalizado> {
  const opciones = { reparto, incisosDudososComoAcotacion: true };
  let anterior: BloqueAnalizado | null = null;
  let renglones: string[] = [];

  for (const bloque of bloques) {
    const actual = analizarBloque(bloque.texto, opciones);
    if (anterior) {
      const adjuntable =
        (actual.clase === "revision" && !/^[—–]/u.test(bloque.texto)) ||
        (anterior.clase === "turno" && actual.clase === "acotacion" && !actual.escenica);
      const ultimo = renglones[renglones.length - 1];
      const sigueTurno =
        anterior.clase === "rotulo" ||
        (anterior.clase === "turno" && !/[.!?…]["'”’»)\]]*$/u.test(ultimo));
      if (anterior.clase !== "estructura" && adjuntable && (!bloque.inicioParrafo || sigueTurno)) {
        renglones.push(bloque.texto);
        continue;
      }
      yield renglones.length === 1 ? anterior : analizarBloque(renglones.join("\n"), opciones);
    }
    anterior = actual;
    renglones = [bloque.texto];
  }
  if (anterior) {
    yield renglones.length === 1 ? anterior : analizarBloque(renglones.join("\n"), opciones);
  }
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
  const propuestas = proponerReparto(bloques);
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
  const fragmentosPorRevisar: string[] = [];
  /** Acotaciones aplazadas: characterId null = escénica/técnica sin hablante. */
  let pendingCues: Array<{ characterId: string | null; texto: string }> = [];
  let pendingLocation: string | null = null;
  const actKeys = new Set<string>();

  function guardarAcotacionesFinales() {
    const scene = scenes.at(-1);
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
      description: "Escena detectada al importar el libreto.",
      sort_order: scenes.length + 1,
      created_at: now,
    };
    scenes.push(scene);
    pendingLocation = null;
    return scene;
  }

  function ensureScene() {
    return scenes.at(-1) ?? nuevaEscena();
  }

  for (const analizado of analizarBloques(bloques, reparto)) {
    const texto = textoCorrido(analizado.original);
    switch (analizado.clase) {
      case "estructura": {
        nuevaEscena(texto.replace(/^#{1,6}\s+/u, ""));
        const act = texto.match(
          /(?:acto|jornada)\s+(?:\d+|[ivxlcdm]+|primer[oa]?|segund[oa]|tercer[oa]?)/iu,
        );
        if (act) actKeys.add(act[0].toLocaleLowerCase("es"));
        break;
      }
      case "transicion": {
        const scene = nuevaEscena();
        scene.description = texto;
        scene.location =
          texto.match(/\b(?:está[n]?|transcurre|ocurre) en ([^.!?]+)/iu)?.[1].trim() ?? null;
        break;
      }
      case "metadato": {
        const lugar = texto.match(/^lugar\b[^:]*:\s*(.*)$/iu)?.[1].replace(/\.$/u, "");
        if (lugar) {
          const scene = scenes.at(-1);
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
        const scene = ensureScene();
        const preparado = prepararEnsayo(analizado, { mostrarAcotaciones: false });
        const character = byId.get(analizado.hablantes[0]);
        if (preparado.requiereRevision || !character) {
          fragmentosPorRevisar.push(analizado.original);
          break;
        }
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
          line_order: lines.length + 1,
          text: preparado.textoHablado,
          cue,
          duration_seconds: duracionLinea(preparado.textoHablado),
          created_at: now,
          character,
        });
        break;
      }
      case "revision":
        fragmentosPorRevisar.push(analizado.original);
        break;
    }
  }

  ensureScene();
  guardarAcotacionesFinales();

  // Personajes que no hablaron ni estaban declarados: se mantienen si hay líneas con su id.
  const usedIds = new Set(lines.map((l) => l.character_id).filter(Boolean) as string[]);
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
    fragmentosPorRevisar,
  };
}
