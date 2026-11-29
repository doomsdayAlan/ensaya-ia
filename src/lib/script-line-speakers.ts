import type { CharacterRecord, ScriptLineWithCharacter } from "@/lib/rehearsal-data";

const conectorDeHablantes = /\s+(?:y|e)\s+/iu;

export function dividirRotuloCompartido(rotulo: string): string[] {
  return rotulo.trim().split(conectorDeHablantes);
}

export function idsDeHablantes(linea: ScriptLineWithCharacter): readonly string[] {
  if (linea.speaker_ids?.length) return linea.speaker_ids;
  return linea.character_id ? [linea.character_id] : [];
}

export function nombreDeHablantes(
  linea: ScriptLineWithCharacter,
  reparto: readonly CharacterRecord[],
): string {
  if (linea.speaker_ids && linea.speaker_ids.length > 1) {
    const porId = new Map(reparto.map((personaje) => [personaje.id, personaje.name]));
    const nombres = linea.speaker_ids.map((id) => porId.get(id)).filter(Boolean);
    if (nombres.length > 1) return nombres.join(" y ");
  }
  return linea.character?.name ?? "";
}

/** En un dispositivo, cada réplica compartida abre un solo turno. */
export function asignarParlamentosCompartidos(
  lineas: ScriptLineWithCharacter[],
  reparto: readonly CharacterRecord[],
  interpretes: ReadonlySet<string>,
  personajeElegido: string | null,
): ScriptLineWithCharacter[] {
  if (!lineas.some((linea) => linea.speaker_ids && linea.speaker_ids.length > 1)) return lineas;
  const porId = new Map(reparto.map((personaje) => [personaje.id, personaje]));
  return lineas.map((linea) => {
    const participantes = linea.speaker_ids;
    if (!participantes || participantes.length < 2) return linea;
    const preferido =
      personajeElegido &&
      interpretes.has(personajeElegido) &&
      participantes.includes(personajeElegido)
        ? personajeElegido
        : null;
    const id = preferido ?? participantes.find((participante) => interpretes.has(participante));
    const character = id ? porId.get(id) : undefined;
    return character && character.id !== linea.character_id
      ? { ...linea, character_id: character.id, character }
      : linea;
  });
}
