import { analyzePcmTake } from "./analyze-take.ts";
import { detectVoiceActivity } from "./vad.ts";
import { analyzeLevels, voiceMaskFromSegments } from "./levels.ts";
import { encodeWavMono16k, resampleMono } from "./wav-encode.ts";

let failed = 0;

function assert(ok: boolean, label: string, detail?: unknown) {
  if (ok) {
    console.log(`OK ${label}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${label}`, detail ?? "");
}

const sr = 16_000;

function tone(seconds: number, freq: number, amplitude = 0.2): Float32Array {
  const n = Math.round(sr * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sr);
  }
  return out;
}

function silence(seconds: number): Float32Array {
  return new Float32Array(Math.round(sr * seconds));
}

function concat(...parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// Silencio total → sin segmentos / incidencia silencio.
{
  const samples = silence(0.5);
  const vad = detectVoiceActivity(samples, sr);
  assert(vad.segmentos.length === 0, "silencio sin segmentos");
  const analyzed = analyzePcmTake({
    takeId: "T-silence",
    lineId: "L1",
    samples,
    sampleRate: sr,
  });
  assert(analyzed.analysis.incidencias.includes("silencio"), "incidencia silencio");
  assert(analyzed.analysis.segmentos.length === 0, "análisis silencio sin segmentos");
}

// Tono con demora → un segmento y demora de entrada.
{
  const samples = concat(silence(0.2), tone(0.4, 220), silence(0.1));
  const analyzed = analyzePcmTake({
    takeId: "T-tone",
    lineId: "L2",
    samples,
    sampleRate: sr,
  });
  assert(analyzed.analysis.segmentos.length >= 1, "tono con al menos un segmento");
  assert(
    (analyzed.analysis.demoraEntradaMs ?? 0) >= 150,
    `demora entrada ~200ms (${analyzed.analysis.demoraEntradaMs})`,
  );
  assert(analyzed.analysis.nivelMedianaDbfs != null, "nivel mediana presente");
  assert(analyzed.wavBlob.type === "audio/wav", "mime wav");
  assert(analyzed.wavBlob.size > 44, "wav con datos");
}

// Saturación sostenida.
{
  const n = Math.round(sr * 0.3);
  const clipped = new Float32Array(n);
  for (let i = 0; i < n; i += 1) clipped[i] = i % 2 === 0 ? 0.999 : -0.999;
  const analyzed = analyzePcmTake({
    takeId: "T-clip",
    lineId: "L3",
    samples: clipped,
    sampleRate: sr,
  });
  assert(analyzed.analysis.saturacionSevera, "saturación severa detectada");
  assert(analyzed.analysis.incidencias.includes("saturacion_severa"), "incidencia saturación");
}

// Remuestreo y cabecera WAV.
{
  const from44 = tone(0.05, 440);
  const down = resampleMono(from44, 16_000, 8_000);
  assert(down.length < from44.length, "remuestreo reduce longitud");
  const wav = encodeWavMono16k(from44, 16_000);
  const view = new DataView(wav);
  const tag = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  assert(tag === "RIFF", "cabecera RIFF");
  assert(view.getUint32(24, true) === 16_000, "sample rate 16k en wav");
}

// Niveles: máscara de voz.
{
  const samples = concat(silence(0.1), tone(0.2, 300));
  const vad = detectVoiceActivity(samples, sr);
  const durationMs = Math.round((samples.length / sr) * 1000);
  const mask = voiceMaskFromSegments(durationMs, vad.segmentos);
  const levels = analyzeLevels(samples, sr, mask);
  assert(levels.nivelMedianaDbfs != null, "mediana de ventanas con voz");
}

if (failed) {
  console.error(`AUDIO TAKE TESTS FAILED: ${failed}`);
  process.exit(1);
}

console.log("AUDIO TAKE TESTS PASSED");
process.exit(0);
