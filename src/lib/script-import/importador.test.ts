/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analizarBloque, proponerReparto } from "./importador.ts";
import { prepararEnsayo } from "./ensayo.ts";

const { reparto, casos } = JSON.parse(
  readFileSync(new URL("./casos.json", import.meta.url), "utf8"),
) as {
  reparto: Array<{ id: string; nombre: string; alias?: string[] }>;
  casos: Array<{
    id: string;
    entrada: string;
    contexto?: { continuacionDe?: string[] };
    esperado: {
      clase: string;
      hablantes: string[];
      ambito?: string;
      faceta?: string;
      anotaciones: Array<{ tipo: string; etiquetas: string[]; texto: string }>;
      textoHablado: string;
      pendiente?: boolean;
    };
  }>;
};
const como = (id: string) => casos.find((c) => c.id === id)!;
function analizar(caso: (typeof casos)[number]) {
  return analizarBloque(caso.entrada, { reparto, ...caso.contexto });
}

for (const caso of casos) {
  test(caso.id, () => {
    const { esperado: e, entrada } = caso;
    const b = analizar(caso);
    assert.equal(b.original, entrada);
    assert.equal(b.clase, e.clase);
    assert.deepEqual(b.hablantes, e.hablantes);
    if (e.ambito) assert.equal(b.ambito, e.ambito);
    if (e.faceta) assert.deepEqual(b.fragmentos[0].etiquetas, [e.faceta]);
    const notas = b.fragmentos
      .filter((f) => ["acotacion", "tecnica"].includes(f.tipo))
      .map((f) => ({
        tipo: f.tipo,
        etiquetas: f.etiquetas,
        texto: entrada.slice(f.desde, f.hasta),
      }));
    assert.deepEqual(notas, e.anotaciones);
    let fin = 0;
    for (const f of b.fragmentos) {
      assert.ok(f.desde >= fin && f.hasta >= f.desde && f.hasta <= entrada.length);
      fin = f.hasta;
    }
    for (const mostrarAcotaciones of [false, true])
      for (const narrarAcotaciones of [false, true])
        for (const personajeUsuario of [null, ...b.hablantes]) {
          const s = prepararEnsayo(b, { mostrarAcotaciones, narrarAcotaciones, personajeUsuario });
          assert.equal(s.requiereRevision, e.pendiente ?? false);
          assert.equal(s.textoHablado, e.textoHablado);
          assert.equal(s.referenciaMemoria, personajeUsuario ? e.textoHablado : "");
          assert.equal(
            s.eventos.filter((x) => x.canal === "microfono").length,
            Number(Boolean(personajeUsuario && e.textoHablado)),
          );
          if (s.requiereRevision) assert.deepEqual(s.eventos, []);
          if (!mostrarAcotaciones) assert.deepEqual(s.anotacionesVisibles, []);
          else if (!s.requiereRevision)
            assert.deepEqual(
              s.anotacionesVisibles.map((x) => x.texto),
              e.anotaciones.map((x) => x.texto),
            );
          if (!narrarAcotaciones) assert.ok(s.eventos.every((x) => x.canal !== "guia"));
          if (personajeUsuario) assert.ok(s.eventos.every((x) => x.canal !== "personaje"));
          if (!personajeUsuario && !narrarAcotaciones)
            assert.deepEqual(
              s.eventos.map((x) => x.texto),
              e.textoHablado ? [e.textoHablado] : [],
            );
        }
  });
}
test("La narración opcional conserva la posición de la acotación entre dos réplicas de la voz sintética", () => {
  const b = analizar(como("intercalada"));
  const s = prepararEnsayo(b, { narrarAcotaciones: true });
  assert.deepEqual(
    s.eventos.map((x) => [x.canal, x.texto]),
    [
      ["personaje", "Espera."],
      ["guia", "Cierra la puerta."],
      ["personaje", "Todavía falta una carta."],
    ],
  );
});
test("La guía termina antes de armar el micrófono del actor", () => {
  const b = analizar(como("intercalada"));
  const s = prepararEnsayo(b, { narrarAcotaciones: true, personajeUsuario: "lia" });
  assert.deepEqual(s.eventos, [
    { canal: "guia", texto: "Cierra la puerta." },
    { canal: "microfono", referencia: "Espera. Todavía falta una carta." },
  ]);
});
test("Una señal técnica nunca pasa al canal de voz del personaje ni a la guía de acotaciones", () => {
  const b = analizar(como("senal-intercalada"));
  const s = prepararEnsayo(b, { mostrarAcotaciones: true, narrarAcotaciones: true });
  assert.deepEqual(s.eventos, [
    { canal: "personaje", hablantes: ["lia"], texto: "Ya viene. No mires." },
  ]);
  assert.equal(s.anotacionesVisibles[0].texto, "[SFX: silbato]");
});
test("Un turno formado solo por una acotación permite narración opcional y cero tomas", () => {
  const b = analizar(como("solo-accion"));
  assert.deepEqual(
    prepararEnsayo(b, { narrarAcotaciones: true, personajeUsuario: "lia" }).eventos,
    [{ canal: "guia", texto: "Pone cara feliz" }],
  );
});
test("El revisor puede recuperar un inciso como hablado sin volver a generar el texto", () => {
  const b = analizar(como("inciso-incierto"));
  const editado = {
    ...b,
    fragmentos: b.fragmentos.map((f) => (f.tipo === "revision" ? { ...f, tipo: "hablado" } : f)),
  };
  assert.equal(
    prepararEnsayo(editado, { personajeUsuario: "lia" }).referenciaMemoria,
    "No sé (por entonces) si quería volver.",
  );
  assert.equal(b.original, editado.original);
});
test("Un intervalo desbordado, solapado o con tipo desconocido detiene la reproducción del bloque", () => {
  const b = analizar(como("intercalada"));
  for (const nota of [{ hasta: 5000 }, { desde: 0 }, { tipo: "otro_tipo" }]) {
    const alterado = {
      ...b,
      fragmentos: b.fragmentos.map((f, i) => (i === 1 ? { ...f, ...nota } : f)),
    };
    assert.equal(prepararEnsayo(alterado).requiereRevision, true);
    assert.deepEqual(prepararEnsayo(alterado).eventos, []);
  }
});
test("El ajuste de lectura es reversible y no modifica los fragmentos originales", () => {
  const b = analizar(como("prefijo-y-final"));
  const original = JSON.stringify(b);
  const antes = prepararEnsayo(b);
  prepararEnsayo(b, { mostrarAcotaciones: true, narrarAcotaciones: true });
  assert.deepEqual(prepararEnsayo(b), antes);
  assert.equal(JSON.stringify(b), original);
});
test("La vista del actor alterna las acotaciones en su lugar original sin modificar su diálogo", () => {
  const b = analizar(como("intercalada"));
  const limpia = prepararEnsayo(b);
  const anotada = prepararEnsayo(b, { mostrarAcotaciones: true });
  assert.deepEqual(
    limpia.vista.map((p) => p.tipo),
    ["hablado", "hablado"],
  );
  assert.deepEqual(
    anotada.vista.map((p) => p.tipo),
    ["hablado", "acotacion", "hablado"],
  );
  assert.equal(limpia.textoHablado, anotada.textoHablado);
  assert.equal(
    anotada.eventos.some((p) => p.canal === "guia"),
    false,
  );
});
test("El reparto distingue a los personajes de intérpretes, señales y nombres mencionados", () => {
  const p = proponerReparto([
    { id: "1", texto: "Personajes: Lía – Emilia; Omar – Pablo." },
    { id: "2", texto: "LÍA: Dile a Vera que regrese." },
    { id: "3", texto: "AUDIO: La lluvia cubre el andén." },
    { id: "4", texto: "Intención dramática: Vera desencadena el conflicto." },
    { id: "5", texto: "Jornada II" },
  ]);
  assert.deepEqual(
    p.map((x) => [x.nombre, x.apoyo]),
    [
      ["Lía", "declarado"],
      ["Omar", "declarado"],
    ],
  );
  assert.deepEqual(
    p[0].evidencias.map((e) => e.blockId),
    ["1", "2"],
  );
});
test("Rótulos aislados y repetidos se conservan con distinta evidencia; los homónimos no se fusionan", () => {
  const p = proponerReparto([
    { id: "a", texto: "DON OMAR: Vengo del puerto." },
    { id: "b", texto: "Omar: Bienvenido." },
    { id: "c", texto: "DON OMAR\n¿Esperabas a alguien?" },
  ]);
  assert.deepEqual(
    p.map((x) => [x.nombre, x.apoyo]),
    [
      ["DON OMAR", "rotulo_repetido"],
      ["Omar", "rotulo_aislado"],
    ],
  );
});
test("Un reparto de teatro escolar conserva los nombres de los papeles familiares", () => {
  const p = proponerReparto([{ id: "a", texto: "Personajes: Lía, su mamá y su papá." }]);
  assert.deepEqual(
    p.map((x) => x.nombre),
    ["Lía", "Mamá", "Papá"],
  );
  assert.equal(p[1].evidencias[0].cita, "su mamá");
});
test("«sus papás», «sus padres» y «los papás» declaran Mamá y Papá", () => {
  for (const lista of [
    "Personajes: Marta y sus papás.",
    "Personajes: Marta y sus padres.",
    "Personajes: Marta y los papás.",
  ]) {
    const p = proponerReparto([{ id: "a", texto: lista }]);
    assert.deepEqual(
      p.map((x) => x.nombre),
      ["Marta", "Mamá", "Papá"],
      lista,
    );
  }
});
test("Rótulos Mamá:/Papá: repetidos entran aunque el elenco declarado no los nombre", () => {
  const p = proponerReparto([
    { id: "0", texto: "Personajes: Marta." },
    { id: "1", texto: "Mamá: Recoge los peluches." },
    { id: "2", texto: "Marta: ¡No!" },
    { id: "3", texto: "Mamá: Lávate las manos." },
    { id: "4", texto: "Papá: Ponte el pijama." },
    { id: "5", texto: "Marta: ¡No!" },
    { id: "6", texto: "Papá: Cepíllate el pelo." },
  ]);
  assert.deepEqual(
    p.map((x) => [x.nombre, x.apoyo]),
    [
      ["Marta", "declarado"],
      ["Mamá", "rotulo_repetido"],
      ["Papá", "rotulo_repetido"],
    ],
  );
});
