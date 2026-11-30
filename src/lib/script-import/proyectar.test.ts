import test from "node:test";
import assert from "node:assert/strict";
import type { RawPdfLine } from "../ai/script-parser";
import { bloquesDesdePdf, bloquesDesdeTexto, separarObras } from "./bloques";
import { buildScriptSetupFromImportador } from "./proyectar";
import { consolidateScriptLines } from "../consolidate-script-lines";
import { asignarParlamentosCompartidos, nombreDeHablantes } from "../script-line-speakers";

test("La importación conserva un parlamento envuelto y abre la escena indicada en prosa", () => {
  const rawText = [
    "Personajes: Lía y Omar.",
    "Lugar en el que transcurre la acción: la estación.",
    "Lía: Sé que el último tren sale del",
    "andén... (Busca una carta entre los",
    "asientos). ¡Ya sé quién la dejó aquí!",
    "Omar: (Se ajusta el sombrero).",
    "",
    "En la siguiente escena, Lía está en casa de su tía. Cae",
    "la noche.",
    "Omar: Entonces dime: ¿quién la dejó?",
    "Lía: (Le entrega la carta) La dejó Elena.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "El último tren", rawText }, "usuario");
  assert.deepEqual(
    setup.scenes.map((scene) => [scene.title, scene.location]),
    [
      ["Escena 1", "la estación"],
      ["Escena 2", "casa de su tía"],
    ],
  );
  assert.equal(
    setup.scenes[1].description,
    "En la siguiente escena, Lía está en casa de su tía. Cae la noche.",
  );
  assert.match(setup.scenes[0].description ?? "", /Se ajusta el sombrero/u);
  assert.deepEqual(
    setup.lines.map((line) => [line.character?.name, line.text]),
    [
      ["Lía", "Sé que el último tren sale del andén... ¡Ya sé quién la dejó aquí!"],
      ["Omar", "Entonces dime: ¿quién la dejó?"],
      ["Lía", "La dejó Elena."],
    ],
  );
  assert.match(setup.lines[0].cue ?? "", /Busca una carta entre los asientos/u);
  assert.equal(setup.script?.raw_text, rawText);
});

test("La portada y el anexo editorial no crean fichas fuera del elenco declarado", () => {
  const rawText = [
    "GUION TEATRAL",
    "TU MENTIRA",
    "D. R. © Comisión Nacional",
    "C. P. 10200, Ciudad de México.",
    "1. La imaginación.",
    "Personajes (por orden de aparición)",
    "• Sol",
    "• Don Pedro",
    "QUEDA EN SEGUNDO PLANO.",
    "SOL: Ya llegué a la plaza.",
    "DON PEDRO: Te esperaba bajo el farol.",
    "ANEXO",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "Tu mentira", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Sol", "Don Pedro"],
  );
  assert.deepEqual(
    setup.lines.map((line) => [line.character?.name, line.text]),
    [
      ["Sol", "Ya llegué a la plaza."],
      ["Don Pedro", "Te esperaba bajo el farol."],
    ],
  );
  for (const editorial of [
    "GUION TEATRAL",
    "TU MENTIRA",
    "DON R",
    "C",
    "1",
    "QUEDA EN SEGUNDO PLANO",
    "ANEXO",
    "COMISIÓN NACIONAL DE LOS DERECHOS HUMANOS",
  ]) {
    assert.equal(
      setup.characters.some((c) => c.name.toLocaleUpperCase("es") === editorial),
      false,
      editorial,
    );
  }
});

test("Una réplica en conjunto usa una sola línea y cada personaje mantiene su papel", () => {
  const rawText = [
    "Personajes: Nora, Elías y Leo.",
    "Escena I",
    "NORA: Escuché pasos en la escalera.",
    "NORA Y ELÍAS: (En voz baja) Apaguemos el farol.",
    "NORA: Dejo la llave en el cajón.",
    "ELÍAS: Me quedo aquí.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "La escalera", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Nora", "Elías", "Leo"],
  );
  const nora = setup.characters[0];
  const elias = setup.characters[1];
  const compartida = setup.lines[1];
  assert.deepEqual(compartida.speaker_ids, [nora.id, elias.id]);
  assert.equal(nombreDeHablantes(compartida, setup.characters), "Nora y Elías");
  assert.equal(compartida.text, "Apaguemos el farol.");
  assert.match(compartida.cue ?? "", /En voz baja/iu);
  assert.equal(consolidateScriptLines(setup.lines).length, 4);
  for (const personaje of [nora, elias]) {
    const ensayo = asignarParlamentosCompartidos(
      setup.lines,
      setup.characters,
      new Set([personaje.id]),
      personaje.id,
    );
    assert.equal(ensayo[1].character_id, personaje.id);
    assert.equal(ensayo[1].id, compartida.id);
    assert.equal(ensayo.filter(({ text }) => text === compartida.text).length, 1);
  }
  const dupla = asignarParlamentosCompartidos(
    setup.lines,
    setup.characters,
    new Set([nora.id, elias.id]),
    elias.id,
  );
  assert.equal(dupla[1].character_id, elias.id);
  assert.equal(dupla.length, setup.lines.length);
  assert.equal(compartida.character_id, nora.id);
});

test("Un parlamento puede ser la única intervención de ambos personajes declarados", () => {
  const rawText = [
    "Personajes: Sara e Irene.",
    "Escena I",
    "SARA E IRENE",
    "Aquí está la caja.",
    "Fin.",
    "",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "La caja", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Sara", "Irene"],
  );
  assert.equal(setup.lines.length, 1);
  assert.deepEqual(
    setup.lines[0].speaker_ids,
    setup.characters.map(({ id }) => id),
  );
});

test("Un rótulo conjunto dudoso acaba en revisión, lejos del turno anterior", () => {
  const rawText = [
    "Personajes: Mara y Pablo.",
    "Escena I",
    "MARA: Ya encontré el papel.",
    "Mara y Iris: Le falta la firma.",
    "PABLO: Buscaré el sello.",
    "Fin.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "El papel", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Mara", "Pablo"],
  );
  assert.deepEqual(
    setup.lines.map(({ text }) => text),
    ["Ya encontré el papel.", "Buscaré el sello."],
  );
  assert.ok(setup.fragmentosPorRevisar?.includes("Mara y Iris: Le falta la firma."));
});

test("Un nombre completo con y se conserva cuando figura como un papel en el reparto", () => {
  const rawText = [
    "Personajes:",
    "• Vidal y Valle — portero de la estación",
    "• Ana",
    "Escena I",
    "VIDAL Y VALLE: Cierro la estación a las seis.",
    "ANA: Regreso mañana.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "La estación", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Vidal y Valle", "Ana"],
  );
  assert.equal(setup.lines[0].character?.name, "Vidal y Valle");
  assert.equal(setup.lines[0].speaker_ids, undefined);
});

test("El texto sin atribución queda en revisión y un narrador del reparto conserva su voz", () => {
  const rawText = [
    "Esta introducción editorial describe la obra.",
    "",
    "Personajes: Rosa y Narrador.",
    "NARRADOR:",
    "La puerta se abrió.",
    "Rosa: En la siguiente escena, yo llevaré la llave.",
    "",
    "Este es un pasaje editorial.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador({ title: "La llave", rawText }, "usuario");
  assert.equal(setup.scenes.length, 1);
  assert.deepEqual(
    setup.lines.map((line) => [line.character?.name, line.text]),
    [
      ["Narrador", "La puerta se abrió."],
      ["Rosa", "En la siguiente escena, yo llevaré la llave."],
    ],
  );
  assert.deepEqual(setup.fragmentosPorRevisar, [
    "Esta introducción editorial describe la obra.",
    "Este es un pasaje editorial.",
  ]);
});

test("Dos obras pueden elegirse por separado y un salto de página conserva el hablante", () => {
  function fila(pagina: number, y: number, texto: string): RawPdfLine {
    return { page: pagina, y, x: 85, text: texto };
  }
  const bloques = bloquesDesdePdf([
    fila(1, 700, "Las botas de Sara"),
    fila(1, 640, "Personajes: Sara y Diego."),
    fila(1, 610, "Sara: Tendremos que ir al"),
    fila(2, 690, "parque (Recoge su abrigo)."),
    fila(2, 660, "Diego: Voy contigo."),
    fila(2, 440, "Una tarde con Julia"),
    fila(2, 394, "Personajes: Julia y Elisa."),
    fila(2, 365, "Julia: Traje una fotografía."),
    fila(2, 347, "Las botas de Sara"),
  ]);
  const obras = separarObras(bloques);
  assert.deepEqual(
    obras.map((obra) => obra.titulo),
    ["Las botas de Sara", "Una tarde con Julia"],
  );
  const libretos = obras.map((obra) =>
    buildScriptSetupFromImportador(
      { title: obra.titulo, rawText: obra.bloques.map((bloque) => bloque.texto).join("\n") },
      "usuario",
      obra.bloques,
    ),
  );
  assert.deepEqual(
    libretos.map((libreto) => libreto.lines.map((linea) => linea.text)),
    [["Tendremos que ir al parque.", "Voy contigo."], ["Traje una fotografía."]],
  );
});

test("Una acotación solo de Mateo no se pega al turno hablado de Mamá", () => {
  const rawText = [
    "Personajes: Mateo, Mamá y Papá.",
    "Lugar en el que transcurre la acción: una casa.",
    "Mateo: ¡Qué pereza! No tengo ganas de ponerme los calcetines, ni los",
    "zapatos... ¡Ya sé lo que puedo hacer! Les haré a creer a mamá y papá que no sé ponerme solo los calcetines ni los zapatos.",
    "Papá: Hola, hijo, ¿aún no te has vestido?",
    "Mateo: Es que me cuesta mucho ponerme los calcetines.",
    "Mamá: ¿Lo has intentado? Si antes sí sabías hacerlo.",
    "Mateo: (Pone cara triste) Es que me cuesta mucho.",
    "Papá: No pasa nada yo lo haré por ti.",
    "Mateo: (Pone cara feliz pues ha logrado su objetivo).",
    "",
    "En la siguiente escena, Mateo está en casa de un amigo.",
    "Mateo: ¡Ya estoy listo! Vamos a jugar.",
    "Mamá: Mateo, ponte los calcetines.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador(
    { title: "Mateo no quiere ponerse los calcetines", rawText },
    "usuario",
  );
  const escena1 = setup.scenes[0];
  const lineasEscena1 = setup.lines.filter((line) => line.scene_id === escena1?.id);
  const primerMateo = lineasEscena1.find((line) => line.character?.name === "Mateo");
  assert.equal(
    primerMateo?.text,
    "¡Qué pereza! No tengo ganas de ponerme los calcetines, ni los zapatos... ¡Ya sé lo que puedo hacer! Les haré a creer a mamá y papá que no sé ponerme solo los calcetines ni los zapatos.",
  );
  const cuesMateo = lineasEscena1
    .filter((line) => line.character?.name === "Mateo")
    .map((line) => line.cue ?? "")
    .join(" · ");
  const felizEnCueMateo = /Pone cara feliz pues ha logrado su objetivo/u.test(cuesMateo);
  const felizEnEscena = /Pone cara feliz pues ha logrado su objetivo/u.test(
    escena1?.description ?? "",
  );
  assert.ok(felizEnCueMateo || felizEnEscena);
  for (const line of setup.lines.filter((l) => l.character?.name === "Mamá")) {
    assert.doesNotMatch(line.cue ?? "", /cara feliz|ha logrado su objetivo/iu);
  }
  assert.equal(
    setup.lines.find(
      (line) => line.character?.name === "Mamá" && /ponte los calcetines/u.test(line.text),
    )?.cue,
    null,
  );
});

test("En la misma escena, la acotación sola de Mateo no pasa al cue de Mamá", () => {
  const rawText = [
    "Personajes: Mateo, Mamá y Papá.",
    "Lugar en el que transcurre la acción: una casa.",
    "Mateo: ¡Qué pereza! No tengo ganas de ponerme los calcetines, ni los",
    "zapatos... ¡Ya sé lo que puedo hacer! Les haré a creer a mamá y papá que no sé ponerme solo los calcetines ni los zapatos.",
    "Mateo: (Pone cara feliz pues ha logrado su objetivo).",
    "Mamá: Mateo, ponte los calcetines.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador(
    { title: "Mateo y la acotación", rawText },
    "usuario",
  );
  const mateo = setup.lines.find((line) => line.character?.name === "Mateo" && line.text.trim());
  const mama = setup.lines.find(
    (line) => line.character?.name === "Mamá" && /ponte los calcetines/u.test(line.text),
  );
  assert.ok(mateo);
  assert.match(mateo?.cue ?? "", /Pone cara feliz pues ha logrado su objetivo/u);
  assert.equal(mama?.cue, null);
});

test("Un compendio con repartos en viñetas distingue un rótulo en mayúsculas de un título", () => {
  const filas: RawPdfLine[] = [
    { page: 1, y: 700, x: 85, text: "El gato curioso" },
    { page: 1, y: 660, x: 85, text: "Personajes:" },
    { page: 1, y: 644, x: 85, text: "● Narrador" },
    { page: 1, y: 628, x: 85, text: "● Gato mayor" },
    { page: 1, y: 590, x: 85, text: "NARRADOR" },
    { page: 1, y: 574, x: 85, text: "El gato salió a caminar." },
    { page: 1, y: 538, x: 85, text: "GATO MAYOR" },
    { page: 1, y: 522, x: 85, text: "Ya sé adónde iré." },
    { page: 2, y: 700, x: 85, text: "El perro valiente." },
    { page: 2, y: 660, x: 85, text: "Personajes:" },
    { page: 2, y: 644, x: 85, text: "● Perro" },
    { page: 2, y: 604, x: 85, text: "PERRO" },
    { page: 2, y: 588, x: 85, text: "Voy a buscar mi pelota. (Mueve la cola)" },
    { page: 2, y: 572, x: 85, text: "Fin." },
  ];
  const obras = separarObras(bloquesDesdePdf(filas));
  assert.deepEqual(
    obras.map((obra) => obra.titulo),
    ["El gato curioso", "El perro valiente"],
  );
  const textoHablado = obras.map((obra) => {
    const setup = buildScriptSetupFromImportador(
      { title: obra.titulo, rawText: obra.bloques.map(({ texto }) => texto).join("\n") },
      "usuario",
      obra.bloques,
    );
    return setup.lines.map((line) => [line.character?.name, line.text]);
  });
  assert.deepEqual(textoHablado, [
    [
      ["Narrador", "El gato salió a caminar."],
      ["Gato mayor", "Ya sé adónde iré."],
    ],
    [["Perro", "Voy a buscar mi pelota."]],
  ]);
});

test("«Esta casa no es una selva» atribuye Mamá y Papá con «sus papás»", () => {
  const rawText = [
    "Personajes: Marta y sus papás.",
    "Érase una niña muy pero que muy desordenada a la que le encantaba bailar y escuchar música.",
    "Marta: ¡Me encanta esta canción! (Sube el volumen de la radio) Me pasaría el día entero bailando y no haría nada más.",
    "Mamá: ¡Qué bien bailas! ¿No crees que es hora de recoger los peluches? Te vas a tropezar...",
    "Marta: ¡No!",
    "Mamá: ¿Te has lavado las manos? Casi es la hora de cenar...",
    "Marta: ¡No!",
    "Mamá: ¿Y qué hacen todos esos cuentos ahí tirados? ¿No los guardas?",
    "Marta: ¡No!",
    "Papá: Es hora de ponerse el pijama.",
    "Marta: ¡No!",
    "Papá: ¿Te has cepillado el pelo?",
    "Marta: ¡No!",
    "Mamá: (Le da un beso a su hija) Un día esta casa va a parecer una selva.",
    "Papá: Muy bien Marta, estoy orgulloso de ti.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador(
    { title: "Esta casa no es una selva", rawText },
    "usuario",
  );
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Marta", "Mamá", "Papá"],
  );
  const deMama = setup.lines.filter((line) => line.character?.name === "Mamá");
  const dePapa = setup.lines.filter((line) => line.character?.name === "Papá");
  assert.equal(deMama.length, 4);
  assert.equal(dePapa.length, 3);
  assert.match(deMama.map((l) => l.text).join(" "), /Qué bien bailas/u);
  assert.match(dePapa.map((l) => l.text).join(" "), /Es hora de ponerse el pijama/u);
  assert.ok((setup.revisionImportacion ?? []).some((f) => /Érase una niña/u.test(f.texto)));
  assert.equal(
    setup.lines.some((line) => /Érase una niña/u.test(line.text)),
    false,
  );
});

test("Caso mínimo: cabecera «sus papás», prosa y siete réplicas de Mamá/Papá", () => {
  const rawText = [
    "Personajes: Marta y sus papás.",
    "Érase una niña muy pero que muy desordenada a la que le encantaba bailar.",
    "Mamá: ¡Qué bien bailas! ¿No crees que es hora de recoger los peluches? Te vas a tropezar...",
    "Mamá: ¿Te has lavado las manos? Casi es la hora de cenar...",
    "Mamá: ¿Y qué hacen todos esos cuentos ahí tirados? ¿No los guardas?",
    "Papá: Es hora de ponerse el pijama.",
    "Papá: ¿Te has cepillado el pelo?",
    "Mamá: (Le da un beso a su hija) Un día esta casa va a parecer una selva.",
    "Papá: Muy bien Marta, estoy orgulloso de ti.",
  ].join("\n");
  const setup = buildScriptSetupFromImportador(
    { title: "Esta casa no es una selva", rawText },
    "usuario",
  );
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    ["Marta", "Mamá", "Papá"],
  );
  const hablado = setup.lines.map((line) => [line.character?.name, line.text]);
  assert.deepEqual(hablado, [
    [
      "Mamá",
      "¡Qué bien bailas! ¿No crees que es hora de recoger los peluches? Te vas a tropezar... ¿Te has lavado las manos? Casi es la hora de cenar... ¿Y qué hacen todos esos cuentos ahí tirados? ¿No los guardas?",
    ],
    ["Papá", "Es hora de ponerse el pijama. ¿Te has cepillado el pelo?"],
    ["Mamá", "Un día esta casa va a parecer una selva."],
    ["Papá", "Muy bien Marta, estoy orgulloso de ti."],
  ]);
  assert.equal(setup.lines.find((l) => l.character?.name === "Mamá")?.cue, null);
  assert.match(
    setup.lines.find((l) => /selva/u.test(l.text) && l.character?.name === "Mamá")?.cue ?? "",
    /beso/u,
  );
  assert.ok((setup.revisionImportacion ?? []).some((f) => /Érase una niña/u.test(f.texto)));
});

test("Un libreto con índice no abre el selector de varias obras", () => {
  const rawText = [
    "Contenido",
    "Prólogo 5",
    "Consideraciones para montar esta obra de teatro 6",
    "Personajes (por orden de aparición) 10",
    "Primer acto 11",
    "Segundo acto 31",
    "Tercer acto 45",
    "Anexo 69",
    "5 6 10 11 31 45 69",
    "",
    "Prólogo",
    "Esta obra se escribió para un taller escolar.",
    "",
    "Consideraciones para montar esta obra de teatro",
    "Conviene ensayar los cambios de luz con calma.",
    "Buena suerte.",
    "",
    "Personajes (por orden de aparición)",
    "• Sol",
    "• Don Pedro",
    "• Raúl",
    "• Stefi",
    "• Lupercio",
    "• María",
    "• Genaro",
    "• Rafaela",
    "• Doctora Alejandra",
    "• Roberto",
    "• Joven 1",
    "• Joven 2",
    "• Casandra",
    "",
    "Primer acto",
    "SOL: Ya llegué a la plaza.",
    "DON PEDRO: Te esperaba bajo el farol.",
    "JOVEN 1 Y JOVEN 2: ¡Pos cuenta!",
    "GENARO Y LUPERCIO: Salucita...",
  ].join("\n");
  const bloques = bloquesDesdeTexto(rawText);
  assert.deepEqual(separarObras(bloques), []);
  const setup = buildScriptSetupFromImportador({ title: "Tu mentira", rawText }, "usuario");
  assert.deepEqual(
    setup.characters.map(({ name }) => name),
    [
      "Sol",
      "Don Pedro",
      "Raúl",
      "Stefi",
      "Lupercio",
      "María",
      "Genaro",
      "Rafaela",
      "Doctora Alejandra",
      "Roberto",
      "Joven 1",
      "Joven 2",
      "Casandra",
    ],
  );
  assert.equal(
    setup.characters.some((c) => /consideraciones|buena suerte/iu.test(c.name)),
    false,
  );
  const posCuenta = setup.lines.filter((line) => line.text === "¡Pos cuenta!");
  assert.equal(posCuenta.length, 1);
  assert.deepEqual(posCuenta[0].speaker_ids, [
    setup.characters.find((c) => c.name === "Joven 1")?.id,
    setup.characters.find((c) => c.name === "Joven 2")?.id,
  ]);
  const salucita = setup.lines.filter((line) => line.text === "Salucita...");
  assert.equal(salucita.length, 1);
  assert.deepEqual(salucita[0].speaker_ids, [
    setup.characters.find((c) => c.name === "Genaro")?.id,
    setup.characters.find((c) => c.name === "Lupercio")?.id,
  ]);
});
