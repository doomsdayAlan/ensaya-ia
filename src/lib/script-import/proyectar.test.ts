import test from "node:test";
import assert from "node:assert/strict";
import type { RawPdfLine } from "../ai/script-parser";
import { bloquesDesdePdf, separarObras } from "./bloques";
import { buildScriptSetupFromImportador } from "./proyectar";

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
