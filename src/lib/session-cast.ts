/** Quién es humano en un ensayo: solo la elección de esa sesión. */

export type SessionCastMember = {
  characterId: string;
  /** Nombre real del participante presente (p. ej. "Ana"). */
  participantName?: string;
  /**
   * Etiqueta legada ("user", "actor-2"). Se usa solo si no hay participantName.
   * @deprecated Preferir participantName.
   */
  actorType?: string;
};

export type SessionRole = {
  characterId: string;
  label: string;
};

export function rolesForSession(input: {
  selectedCharacterId: string | null;
  sessionCast?: SessionCastMember[] | null;
}): SessionRole[] {
  const cast = (input.sessionCast ?? []).filter((item) => item.characterId);
  if (cast.length > 0) {
    return cast.map((item, index) => ({
      characterId: item.characterId,
      label: memberLabel(item, index),
    }));
  }
  if (!input.selectedCharacterId) return [];
  return [{ characterId: input.selectedCharacterId, label: "Tú" }];
}

function memberLabel(item: SessionCastMember, index: number) {
  const named = item.participantName?.trim();
  if (named) return named;
  return castLabel(item.actorType ?? "", index);
}

function castLabel(actorType: string, index: number) {
  if (actorType.startsWith("actor-")) return `Actor ${actorType.slice("actor-".length)}`;
  if (index === 0 || actorType === "user") return "Tú";
  return "Tú";
}

/** Nombres únicos de participantes humanos en el reparto de la sesión. */
export function participantNamesInCast(sessionCast?: SessionCastMember[] | null): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of sessionCast ?? []) {
    if (!item.characterId) continue;
    const label = memberLabel(item, names.length);
    const key = label.toLocaleLowerCase("es");
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(label);
  }
  return names;
}

/** Ensayo presencial: dos o más personas distintas en un solo dispositivo. */
export function isPresencialCast(sessionCast?: SessionCastMember[] | null): boolean {
  return participantNamesInCast(sessionCast).length >= 2;
}

export function roleLabelFor(characterId: string | null | undefined, roles: SessionRole[]) {
  if (!characterId) return "voz";
  return roles.find((role) => role.characterId === characterId)?.label ?? "voz";
}

export function humanIdsFor(roles: SessionRole[]) {
  return new Set(roles.map((role) => role.characterId));
}

/** El catálogo no guarda un humano fijo. La persona se elige al empezar el ensayo. */
export function catalogActorType(actorType: string | null | undefined) {
  if (!actorType || actorType === "user" || actorType.startsWith("actor-")) return "ai";
  return actorType;
}

export function isProtectedSeed(
  script: { id?: string | null; source_type?: string | null } | null | undefined,
  seedId: string,
) {
  if (!script || typeof script !== "object") return false;
  return script.source_type === "seed" || script.id === seedId;
}

export type DeleteDecision = "ok" | "missing" | "seed";

export function scriptDeleteDecision(
  script: { id?: string | null; source_type?: string | null } | string | null | undefined,
  seedId: string,
): DeleteDecision {
  if (typeof script === "string" || !script || typeof script !== "object" || !script.id) {
    return "missing";
  }
  if (isProtectedSeed(script, seedId)) return "seed";
  return "ok";
}

/**
 * Actualiza el reparto al elegir intérprete de un personaje.
 * `participantName` null o vacío = Voz (IA); no borra el resto del reparto.
 */
export function assignParticipantToCharacter(
  current: SessionCastMember[] | null | undefined,
  characterId: string,
  participantName: string | null,
): SessionCastMember[] | null {
  const without = (current ?? []).filter((item) => item.characterId !== characterId);
  const name = participantName?.trim() ?? "";
  if (!name) return without.length > 0 ? without : null;
  return [...without, { characterId, participantName: name, actorType: name }];
}
