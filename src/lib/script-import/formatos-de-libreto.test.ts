import test from "node:test";
import assert from "node:assert/strict";
import type { RawPdfLine } from "../ai/script-parser";
import { bloquesDesdePdf, separarObras } from "./bloques";
import { buildScriptSetupFromImportador } from "./proyectar";
import { UMBRAL_CONFIANZA } from "./importador";

// Todos los fragmentos son inventados para estas pruebas.
function libreto(renglones: string[]) {
  assert.ok(renglones.length >= 6 && renglones.length <= 10);
  return buildScriptSetupFromImportador(
    { title: "Ejercicio de importación", rawText: renglones.join("\n") },
    "prueba",
  );
}

function parlamentos(setup: ReturnType<typeof libreto>) {
  return setup.lines.map((linea) => [linea.character?.name, linea.text]);
}

test("reconoce rótulos en mayúsculas en su propio renglón aun sin lista previa", () => {
  const setup = libreto([
    "ESCENA I",
    "ANA",
    "Dejé el sombrero junto a la puerta.",
    "BRUNO",
    "Lo vi desde el jardín.",
    "ANA",
    "Volveré en un minuto.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["ANA", "Dejé el sombrero junto a la puerta."],
    ["BRUNO", "Lo vi desde el jardín."],
    ["ANA", "Volveré en un minuto."],
  ]);
});

test("acepta punto, punto con guion, raya y una acotación pegada al nombre", () => {
  const setup = libreto([
    "Personajes: Mateo y Sol.",
    "Escena I",
    "MATEO.- Deja el farol aquí.",
    "SOL. Lo pongo junto al banco.",
    "MATEO — Ahora veo la llave.",
    "SOL.",
    "Está debajo de la tabla.",
    "MATEO (enojado): Ya la habías visto.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["Mateo", "Deja el farol aquí."],
    ["Sol", "Lo pongo junto al banco."],
    ["Mateo", "Ahora veo la llave."],
    ["Sol", "Está debajo de la tabla."],
    ["Mateo", "Ya la habías visto."],
  ]);
  assert.equal(setup.lines[4].cue, "enojado");
});

test("une D. con DON y D.ª con DOÑA y mantiene a JUAN como papel independiente", () => {
  const setup = libreto([
    "REPARTO",
    "• DON JUAN, viajero del puerto",
    "• JUAN, hermano de Inés",
    "• DOÑA INÉS, encargada de la estación",
    "ESCENA I",
    "D. JUAN.- Llevo el mapa en el bolsillo.",
    "JUAN: Traigo la lámpara.",
    "DON JUAN — Esperemos tras el puente.",
    "D.ª INÉS: El puente se movió.",
    "DOÑA INÉS. Hay otro camino.",
  ]);
  assert.deepEqual(
    setup.characters.map((c) => c.name),
    ["DON JUAN", "JUAN", "DOÑA INÉS"],
  );
  assert.equal(setup.lines[0].character_id, setup.lines[2].character_id);
  assert.notEqual(setup.lines[0].character_id, setup.lines[1].character_id);
  assert.equal(setup.lines[3].text, "El puente se movió. Hay otro camino.");
});

test("agrupa actos por número y conserva romanos, cuadros y ordinales arábigos", () => {
  const setup = libreto([
    "Personajes: Lía y Noé.",
    "ACTO I",
    "Acto primero",
    "ESCENA II",
    "LÍA: Se abrió el taller.",
    "Cuadro 1",
    "NOÉ: Tengo el martillo.",
    "Acto segundo",
    "Escena 3ª",
    "LÍA: Devuélvelo a su caja.",
  ]);
  assert.equal(setup.script?.act_count, 2);
  assert.deepEqual(
    setup.scenes.map((s) => s.title),
    ["ESCENA II", "Cuadro 1", "Escena 3ª"],
  );
  assert.deepEqual(
    setup.lines.map((l) => l.scene_id),
    setup.scenes.map((s) => s.id),
  );
  assert.match(setup.scenes[2].description ?? "", /Acto segundo/u);
});

test("acepta ordinal escrito de dos palabras y encabezado invertido", () => {
  const setup = libreto([
    "Personajes: Mara y León.",
    "TERCER ACTO",
    "Escena vigésima primera",
    "MARA: Es temprano.",
    "Cuadro cuarto",
    "LEÓN: Esperaré fuera.",
    "Jornada quinta",
    "MARA: Cambió el viento.",
  ]);
  assert.equal(setup.script?.act_count, 2);
  assert.equal(setup.scenes[0].title, "Escena vigésima primera");
  assert.equal(setup.scenes[1].title, "Cuadro cuarto");
  assert.match(setup.scenes[2].description ?? "", /Jornada quinta/u);
});

test("usa la lista inicial sin viñetas y separa las descripciones", () => {
  const setup = libreto([
    "Personajes",
    "MAMÁ, madre de Mateo",
    "MATEO, hijo de Mamá",
    "Escena I",
    "MAMA: El libro quedó en la cocina.",
    "MATEO: Lo guardo cuando vuelva.",
  ]);
  assert.deepEqual(
    setup.characters.map((c) => c.name),
    ["MAMÁ", "MATEO"],
  );
  assert.equal(setup.lines[0].character?.name, "MAMÁ");
  assert.ok(setup.lines.every((l) => l.confianza === 98));
  assert.deepEqual(setup.fragmentosPorRevisar, []);
});

test("reconoce repartos iniciales sin encabezado con pistas de lista", () => {
  const setup = libreto([
    "• LUNA, guardiana del pueblo",
    "• ELÍAS, aprendiz de relojero",
    "ESCENA I",
    "LUNA",
    "Llegaste temprano.",
    "ELÍAS: Traigo una cuerda.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["LUNA", "Llegaste temprano."],
    ["ELÍAS", "Traigo una cuerda."],
  ]);
  assert.ok(setup.lines.every((l) => l.confianza === 98));
});

test("conserva dos nombres explícitos que solo difieren por una tilde", () => {
  const setup = libreto([
    "Personajes: León y Leon.",
    "Escena I",
    "LEÓN: Yo abrí la ventana.",
    "LEON: Yo cerré la puerta.",
    "LEÓN: Falta la llave.",
    "LEON: La guardé yo.",
  ]);
  assert.deepEqual(
    setup.characters.map((c) => c.name),
    ["León", "Leon"],
  );
  assert.notEqual(setup.lines[0].character_id, setup.lines[1].character_id);
  assert.ok(setup.lines.every((l) => l.confianza === 98));
});

test("limpia márgenes y recompone una palabra cortada entre páginas sin perder hablante", () => {
  const filas: RawPdfLine[] = [
    { page: 1, y: 780, x: 115, text: "Cuaderno de escenas" },
    { page: 1, y: 619, x: 90, text: "ACTO I" },
    { page: 1, y: 145, x: 90, text: "LÍA: Deja la lám-" },
    { page: 1, y: 65, x: 90, text: "Pág. 1 de 2" },
    { page: 1, y: 40, x: 115, text: "Pie editorial | 15" },
    { page: 2, y: 781, x: 115, text: "Cuaderno de escenas" },
    { page: 2, y: 709, x: 90, text: "para junto al farol." },
    { page: 2, y: 670, x: 90, text: "OMAR: La pondré en el centro." },
    { page: 2, y: 65, x: 90, text: "2" },
    { page: 2, y: 40, x: 115, text: "Pie editorial | 16" },
  ].map((fila) => ({ ...fila, pageHeight: 842 }));
  const bloques = bloquesDesdePdf(filas);
  const rawText = filas.map((fila) => fila.text).join("\n");
  const setup = buildScriptSetupFromImportador({ title: "El farol", rawText }, "prueba", bloques);
  assert.equal(bloques.length, 4);
  assert.deepEqual(parlamentos(setup), [
    ["LÍA", "Deja la lámpara junto al farol."],
    ["OMAR", "La pondré en el centro."],
  ]);
  assert.equal(setup.script?.raw_text, rawText);
});

test("conserva un guion léxico conocido y reconoce el salto de página de texto", () => {
  const setup = libreto([
    "Personajes: Ada y Luz.",
    "Escena I",
    "ADA: Encontré un modelo teórico-",
    "\fPágina 2",
    "práctico para el baile.",
    "LUZ: El músi-",
    "co lo entiende.",
    "ADA: Empecemos.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["Ada", "Encontré un modelo teórico-práctico para el baile."],
    ["Luz", "El músico lo entiende."],
    ["Ada", "Empecemos."],
  ]);
});

test("separa paréntesis y corchetes repartidos en varias líneas y acotaciones sin tipografía", () => {
  const setup = libreto([
    "Personajes: Clara y Diego.",
    "Escena I",
    "ENTRA CLARA con una caja.",
    "CLARA: [Mira al fondo",
    "y espera la señal.] Aún queda sal. (Busca el vaso",
    "junto a la lámpara.)",
    "DIEGO: Solo queda un vaso.",
    "",
    "(Se levanta",
    "y va hasta la puerta.)",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["Clara", "Aún queda sal."],
    ["Diego", "Solo queda un vaso."],
  ]);
  assert.match(
    setup.lines[0].cue ?? "",
    /Entra Clara.*Mira al fondo y espera.*Busca el vaso junto/iu,
  );
  assert.match(setup.scenes[0].description ?? "", /Se levanta y va hasta la puerta/u);
});

test("preserva versos sucesivos en line.text sin crear un turno por verso", () => {
  const setup = libreto([
    "Personajes: Don Juan e Inés.",
    "ACTO I",
    "DON JUAN",
    "Dejo la lámpara encendida,",
    "en la ventana más alta,",
    "para ver si el alba canta.",
    "INÉS: Ya volvió la brisa.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["Don Juan", "Dejo la lámpara encendida,\nen la ventana más alta,\npara ver si el alba canta."],
    ["Inés", "Ya volvió la brisa."],
  ]);
});

test("una marca de verso conserva una tirada corta con una indicación intermedia", () => {
  const setup = libreto([
    "Texto en verso",
    "PERSONAJES: Mara y Luis.",
    "ESCENA I",
    "MARA: Traigo sombra de la sierra.",
    "[Levanta el farol]",
    "Queda luz sobre la tierra.",
    "LUIS: Aquí guardo el camino.",
  ]);
  assert.equal(setup.lines[0].text, "Traigo sombra de la sierra.\nQueda luz sobre la tierra.");
  assert.equal(setup.lines[0].cue, "Levanta el farol");
});

test("una columna angosta de prosa se recompone con espacios", () => {
  const setup = libreto([
    "Personajes: Gina y Alba.",
    "Escena I",
    "GINA: Antes de salir guarda la",
    "bolsa pequeña donde vas a poner",
    "nuestro cuaderno de tapas rojas.",
    "ALBA: Voy por él en este momento.",
    "GINA: Esperaré junto a la puerta.",
  ]);
  assert.equal(
    setup.lines[0].text,
    "Antes de salir guarda la bolsa pequeña donde vas a poner nuestro cuaderno de tapas rojas.",
  );
});

test("conserva al narrador del reparto y deja los turnos dudosos con puntuación", () => {
  const setup = libreto([
    "Personajes: Luz, Rudi y Narrador.",
    "Escena I",
    "NARRADOR: Dos sombras llegaron al jardín.",
    "LUZ: Todo está listo.",
    "—¿Quién abrió la puerta?",
    "RUDI: Pregunta en la cocina.",
    "SOMBRA.",
    "Vi pasos junto al río.",
  ]);
  assert.deepEqual(
    setup.lines.map((l) => l.character?.name),
    ["Narrador", "Luz", "Rudi"],
  );
  assert.ok(setup.lines.every((l) => (l.confianza ?? 0) >= UMBRAL_CONFIANZA));
  assert.deepEqual(setup.fragmentosPorRevisar, [
    "—¿Quién abrió la puerta?",
    "SOMBRA.\nVi pasos junto al río.",
  ]);
  assert.ok(setup.revisionImportacion?.every((r) => r.confianza < UMBRAL_CONFIANZA));
});

test("una acotación sin cierre queda en revisión y el siguiente turno se recupera", () => {
  const setup = libreto([
    "Personajes: Lía y Sol.",
    "Escena I",
    "LÍA: Sí. (Se asoma al",
    "corredor y busca a Sol",
    "SOL: Aquí está tu bolso.",
    "LÍA: Muchas gracias.",
  ]);
  assert.deepEqual(parlamentos(setup), [
    ["Sol", "Aquí está tu bolso."],
    ["Lía", "Muchas gracias."],
  ]);
  assert.equal(setup.revisionImportacion?.[0].motivo, "acotacion_incompleta");
  assert.match(setup.fragmentosPorRevisar?.[0] ?? "", /corredor y busca a Sol/u);
});

test("mantiene el selector de dos obras con reparto local", () => {
  const lineas = [
    "La visita",
    "Personajes: Ana y Eva.",
    "Escena I",
    "ANA: ¿Vino alguien?",
    "EVA: Llegó tu vecino.",
    "",
    "La ventana",
    "Reparto: Leo y Sol.",
    "LEO: ¿Está abierta?",
    "SOL: Sí, entra el aire.",
  ];
  const obras = separarObras(
    lineas.filter(Boolean).map((texto, i) => ({
      id: String(i),
      texto,
      inicioParrafo: true,
    })),
  );
  assert.deepEqual(
    obras.map((o) => o.titulo),
    ["La visita", "La ventana"],
  );
  assert.equal(obras[0].bloques.at(-1)?.texto, "EVA: Llegó tu vecino.");
  assert.equal(obras[1].bloques[0].texto, "Reparto: Leo y Sol.");
});
