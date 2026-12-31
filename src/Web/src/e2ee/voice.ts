export const MAX_VOICE_SECONDS = 60;
export function pcmToWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000 || samples.length < 1 || samples.length > sampleRate * MAX_VOICE_SECONDS) throw new Error("Voice recording is limited to 60 seconds at 8–48 kHz");
  const bytes = new ArrayBuffer(44 + samples.length * 2); const view = new DataView(bytes);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE"); text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { if (!Number.isFinite(samples[i])) throw new Error("Invalid audio sample"); const sample = Math.max(-1, Math.min(1, samples[i])); view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true); }
  return bytes;
}
export function microphoneAllowed(document: Document): boolean { const policy = (document as Document & { permissionsPolicy?: { allowsFeature(name: string): boolean }; featurePolicy?: { allowsFeature(name: string): boolean } }).permissionsPolicy ?? (document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy; return policy?.allowsFeature("microphone") === true; }
