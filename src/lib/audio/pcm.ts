import type { CaptureTrackSettings } from "./types.ts";

export type DecodedPcm = {
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
};

function mixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  if (channels <= 1) return buffer.getChannelData(0).slice();
  const out = new Float32Array(length);
  for (let c = 0; c < channels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i += 1) {
      out[i] = (out[i] ?? 0) + (data[i] ?? 0) / channels;
    }
  }
  return out;
}

/**
 * Decodifica un blob de MediaRecorder a PCM mono float32 vía Web Audio.
 */
export async function decodeBlobToPcm(blob: Blob): Promise<DecodedPcm> {
  if (!blob.size) {
    return { samples: new Float32Array(0), sampleRate: 16_000, durationMs: 0 };
  }
  const AudioCtx =
    typeof window !== "undefined"
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) {
    throw new Error("AudioContext no disponible para decodificar la toma.");
  }
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const samples = mixToMono(audioBuffer);
    const sampleRate = audioBuffer.sampleRate;
    const durationMs = Math.round((samples.length / sampleRate) * 1000);
    return { samples, sampleRate, durationMs };
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

export function readCaptureSettings(
  track: MediaStreamTrack | null | undefined,
): CaptureTrackSettings | null {
  if (!track || typeof track.getSettings !== "function") return null;
  try {
    const s = track.getSettings();
    return {
      autoGainControl: typeof s.autoGainControl === "boolean" ? s.autoGainControl : null,
      noiseSuppression: typeof s.noiseSuppression === "boolean" ? s.noiseSuppression : null,
      echoCancellation: typeof s.echoCancellation === "boolean" ? s.echoCancellation : null,
      sampleRate: typeof s.sampleRate === "number" ? s.sampleRate : null,
      channelCount: typeof s.channelCount === "number" ? s.channelCount : null,
    };
  } catch {
    return null;
  }
}
