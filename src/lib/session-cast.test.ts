import {
  assignParticipantToCharacter,
  isPresencialCast,
  participantNamesInCast,
  roleLabelFor,
  rolesForSession,
} from "./session-cast.ts";

let failed = 0;

function assert(ok: boolean, label: string, detail?: unknown) {
  if (ok) {
    console.log(`OK ${label}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${label}`, detail ?? "");
}

const caperucita = "char-caperucita";
const lobo = "char-lobo";
const abuela = "char-abuela";

const castDos = [
  { characterId: caperucita, participantName: "Ana" },
  { characterId: lobo, participantName: "Luis" },
];

const rolesDos = rolesForSession({ selectedCharacterId: caperucita, sessionCast: castDos });
assert(roleLabelFor(caperucita, rolesDos) === "Ana", "Ana interpreta a Caperucita");
assert(roleLabelFor(lobo, rolesDos) === "Luis", "Luis interpreta al Lobo");
assert(roleLabelFor(abuela, rolesDos) === "voz", "Abuela sigue en voz");
assert(participantNamesInCast(castDos).join(",") === "Ana,Luis", "nombres Ana y Luis");
assert(isPresencialCast(castDos), "2 participantes = presencial");

const castTres = [...castDos, { characterId: abuela, participantName: "Marta" }];
assert(participantNamesInCast(castTres).length === 3, "3 participantes con nombre");
assert(isPresencialCast(castTres), "3 participantes = presencial");

const afterChoose = assignParticipantToCharacter(castDos, abuela, null);
assert(
  afterChoose?.length === 2 &&
    afterChoose.some((m) => m.characterId === caperucita && m.participantName === "Ana") &&
    afterChoose.some((m) => m.characterId === lobo && m.participantName === "Luis"),
  "elegir Voz en otro personaje no borra el reparto",
);

const clearedOne = assignParticipantToCharacter(castDos, lobo, null);
assert(
  clearedOne?.length === 1 && clearedOne[0]?.participantName === "Ana",
  "quitar a Luis deja a Ana",
);

const replaced = assignParticipantToCharacter(castDos, lobo, "Pedro");
assert(
  replaced?.find((m) => m.characterId === lobo)?.participantName === "Pedro" &&
    replaced?.find((m) => m.characterId === caperucita)?.participantName === "Ana",
  "reasignar Lobo a Pedro conserva a Ana",
);

const soloUno = [{ characterId: caperucita, participantName: "Ana" }];
assert(!isPresencialCast(soloUno), "1 participante no es presencial");
assert(!isPresencialCast(null), "sin cast no es presencial");

// Elegir personaje (selectedCharacterId) no implica borrar sessionCast:
// rolesForSession sigue leyendo el cast intacto.
const rolesTrasElegir = rolesForSession({
  selectedCharacterId: lobo,
  sessionCast: castDos,
});
assert(rolesTrasElegir.length === 2, "elegir un personaje no borra el reparto en roles");
assert(roleLabelFor(caperucita, rolesTrasElegir) === "Ana", "Ana sigue tras elegir otro");

if (failed) {
  console.error(`SESSION CAST TESTS FAILED: ${failed}`);
  process.exit(1);
}
console.log("SESSION CAST TESTS PASSED");
process.exit(0);
