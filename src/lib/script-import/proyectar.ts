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

export type TextoBloque = { id: string; texto: string };

/** Parte el texto en bloques sin sanitizeRawText (conserva comillas y rayas). */
export function bloquesDesdeTexto(rawText: string): TextoBloque[] {
  const normalizado = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lineas = normalizado.split("\n");
  const bloques: TextoBloque[] = [];
  let indice = 0;
  for (const linea of lineas) {
    if (!linea.trim()) continue;
    indice += 1;
    bloques.push({ id: `b${indice}`, texto: linea });
  }
  return bloques;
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
    .map((f: { desde: number; hasta: number }) => bloque.original.slice(f.desde, f.hasta).trim())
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
  let sceneOrder = 0;
  let lineOrder = 0;
  let continuacionDe: string[] = [];
  let pendingCues: string[] = [];
  const actKeys = new Set<string>();

  function ensureScene(title?: string) {
    if (!scenes.length) {
      sceneOrder += 1;
      scenes.push({
        id: `local-scene-${crypto.randomUUID()}`,
        script_id: scriptId,
        title: title?.trim() || "Escena 1",
        location: null,
        description: "Escena detectada al importar el libreto.",
        sort_order: sceneOrder,
        created_at: now,
      });
    }
    return scenes[scenes.length - 1]!;
  }

  function nuevaEscena(titulo: string) {
    sceneOrder += 1;
    const scene: SceneRecord = {
      id: `local-scene-${crypto.randomUUID()}`,
      script_id: scriptId,
      title: titulo.trim() || `Escena ${sceneOrder}`,
      location: null,
      description: "Escena detectada al importar el libreto.",
      sort_order: sceneOrder,
      created_at: now,
    };
    scenes.push(scene);
    pendingCues = [];
    continuacionDe = [];
    return scene;
  }

  for (const bloque of bloques) {
    const analizado = analizarBloque(bloque.texto, {
      reparto: reparto as Array<{ id: string; nombre: string; alias?: string[] }>,
      continuacionDe,
    });

    if (analizado.clase === "estructura") {
      nuevaEscena(analizado.original.trim());
      const act = analizado.original.match(
        /(?:acto|jornada)\s+(?:\d+|[ivxlcdm]+|primer[oa]?|segund[oa]|tercer[oa]?)/iu,
      );
      if (act) actKeys.add(act[0].toLocaleLowerCase("es"));
      continue;
    }

    if (analizado.clase === "metadato") {
      if (!script.description?.includes(analizado.original.trim())) {
        script.description = [script.description, analizado.original.trim()]
          .filter(Boolean)
          .join(" ");
      }
      continuacionDe = [];
      continue;
    }

    if (analizado.clase === "intencion") {
      const scene = ensureScene();
      const valor = analizado.fragmentos
        .map((f: { desde: number; hasta: number }) => analizado.original.slice(f.desde, f.hasta))
        .join("")
        .trim();
      scene.description = [scene.description, valor].filter(Boolean).join(" ");
      continuacionDe = [];
      continue;
    }

    if (analizado.clase === "rotulo") {
      continuacionDe = [...analizado.hablantes];
      continue;
    }

    if (analizado.clase === "tecnica" || analizado.clase === "acotacion") {
      const texto = analizado.original.trim();
      pendingCues.push(
        (texto.startsWith("(") && texto.endsWith(")")) ||
          (texto.startsWith("[") && texto.endsWith("]"))
          ? texto.slice(1, -1).trim()
          : texto,
      );
      continuacionDe = [];
      continue;
    }

    if (analizado.clase === "revision") {
      const scene = ensureScene();
      lineOrder += 1;
      lines.push({
        id: `local-line-${crypto.randomUUID()}`,
        scene_id: scene.id,
        character_id: null,
        line_order: lineOrder,
        text: analizado.original.trim(),
        cue: pendingCues.length ? pendingCues.join(" · ") : null,
        duration_seconds: duracionLinea(analizado.original),
        created_at: now,
        character: null,
      });
      pendingCues = [];
      continuacionDe = [];
      continue;
    }

    if (analizado.clase === "turno") {
      const scene = ensureScene();
      const preparado = prepararEnsayo(analizado, { mostrarAcotaciones: false });
      const cue = unirAcotaciones(analizado, pendingCues);
      pendingCues = [];
      const speakerId = analizado.hablantes[0] ?? null;
      const character = speakerId ? (byId.get(speakerId) ?? null) : null;

      if (preparado.textoHablado.trim()) {
        lineOrder += 1;
        lines.push({
          id: `local-line-${crypto.randomUUID()}`,
          scene_id: scene.id,
          character_id: character?.id ?? null,
          line_order: lineOrder,
          text: preparado.textoHablado,
          cue,
          duration_seconds: duracionLinea(preparado.textoHablado),
          created_at: now,
          character,
        });
      } else if (cue) {
        // Solo acotación/señal: no crea línea de memorización ni micrófono.
        // Queda en cue pendiente de la siguiente línea hablada, o se descarta si no hay más.
        pendingCues.push(cue);
      }

      // Un turno completo no arrastra continuación; un rótulo vacío sí.
      continuacionDe = preparado.textoHablado.trim() ? [] : [...analizado.hablantes];
      continue;
    }

    continuacionDe = [];
  }

  ensureScene();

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
  };
}
