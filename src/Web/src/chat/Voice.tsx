import { useEffect, useRef, useState } from "react";
import { Mic, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import type { EncryptedEngine } from "../e2ee/engine";
import { MAX_VOICE_SECONDS, microphoneAllowed } from "../e2ee/voice";

type Capture = { stream: MediaStream; context: AudioContext; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; gain: GainNode; chunks: Float32Array[]; samples: number; started: number; timer: ReturnType<typeof setInterval> };

export const voiceSupported = () => typeof document !== "undefined" && microphoneAllowed(document) && Boolean(navigator.mediaDevices?.getUserMedia) && typeof AudioContext !== "undefined";

/**
 * Compact recorder: PCM stays in memory, is encoded to WAV inside the crypto worker, and is only
 * ever uploaded sealed. Nothing is written to disk or public folders; buffers are zeroed after use.
 */
export function VoiceRecorder({ engine, disabled, onSend, onCancel }: { engine: EncryptedEngine; disabled: boolean; onSend: (file: File) => Promise<void>; onCancel: () => void }) {
  const capture = useRef<Capture | null>(null); const mounted = useRef(true);
  const [phase, setPhase] = useState<"idle" | "recording" | "preview" | "sending">("idle");
  const [seconds, setSeconds] = useState(0); const [levels, setLevels] = useState<number[]>([]);
  const [file, setFile] = useState<File | null>(null); const [url, setUrl] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  function release(value: Capture) { clearInterval(value.timer); value.processor.onaudioprocess = null; value.source.disconnect(); value.processor.disconnect(); value.gain.disconnect(); value.stream.getTracks().forEach(track => track.stop()); void value.context.close().catch(() => undefined); }
  useEffect(() => { mounted.current = true; void start(); return () => { mounted.current = false; const value = capture.current; capture.current = null; if (value) { release(value); value.chunks.forEach(chunk => chunk.fill(0)); } }; }, []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function start() {
    if (capture.current) return; setError(null); let stream: MediaStream | null = null; let context: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      context = new AudioContext({ sampleRate: 48000 }); await context.resume();
      const rate = context.sampleRate; if (rate < 8000 || rate > 48000) throw new Error("rate");
      const source = context.createMediaStreamSource(stream); const processor = context.createScriptProcessor(4096, 1, 1); const gain = context.createGain(); gain.gain.value = 0;
      const value: Capture = { stream, context, source, processor, gain, chunks: [], samples: 0, started: Date.now(), timer: setInterval(() => { const elapsed = Math.floor((Date.now() - value.started) / 1000); if (mounted.current) setSeconds(elapsed); if (elapsed >= MAX_VOICE_SECONDS) void stop(); }, 250) };
      capture.current = value; setSeconds(0); setLevels([]); setPhase("recording");
      processor.onaudioprocess = event => {
        if (capture.current !== value) return; const input = event.inputBuffer.getChannelData(0);
        const count = Math.min(input.length, rate * MAX_VOICE_SECONDS - value.samples); if (count > 0) { value.chunks.push(input.slice(0, count)); value.samples += count; }
        let peak = 0; for (let i = 0; i < input.length; i += 16) peak = Math.max(peak, Math.abs(input[i]));
        if (mounted.current) setLevels(current => [...current.slice(-47), Math.min(1, peak * 1.6)]);
        if (value.samples >= rate * MAX_VOICE_SECONDS) void stop();
      };
      source.connect(processor); processor.connect(gain); gain.connect(context.destination);
    } catch { stream?.getTracks().forEach(track => track.stop()); void context?.close().catch(() => undefined); if (mounted.current) { setError("تعذر الوصول إلى الميكروفون. تحقق من الإذن في المتصفح."); setPhase("idle"); } }
  }
  async function stop() {
    const value = capture.current; if (!value) return; capture.current = null; release(value);
    try {
      const samples = new Float32Array(value.samples); let offset = 0; for (const chunk of value.chunks) { samples.set(chunk, offset); offset += chunk.length; chunk.fill(0); } value.chunks.length = 0;
      if (samples.length < value.context.sampleRate / 2) { samples.fill(0); if (mounted.current) { setError("التسجيل قصير جداً."); setPhase("idle"); } return; }
      const result = await engine.worker.operational<{ bytes: ArrayBuffer }>({ op: "voice.encode", samples: samples.buffer, sampleRate: value.context.sampleRate }); samples.fill(0);
      const next = new File([result.bytes], `voice-${crypto.randomUUID()}.wav`, { type: "audio/wav" });
      if (mounted.current) { setFile(next); setUrl(URL.createObjectURL(next)); setPhase("preview"); }
    } catch { if (mounted.current) { setError("تعذر ترميز التسجيل."); setPhase("idle"); } }
  }
  function discard() { const value = capture.current; capture.current = null; if (value) { release(value); value.chunks.forEach(chunk => chunk.fill(0)); } setFile(null); if (url) URL.revokeObjectURL(url); setUrl(null); onCancel(); }
  async function send() { if (!file) return; setPhase("sending"); try { await onSend(file); if (mounted.current) { if (url) URL.revokeObjectURL(url); setUrl(null); setFile(null); onCancel(); } } catch { if (mounted.current) { setPhase("preview"); setError("تعذر إرسال الرسالة الصوتية. أعد المحاولة."); } } }
  const mm = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <div className="voice-recorder" role="group" aria-label="تسجيل رسالة صوتية">
    <button type="button" className="btn btn-ghost btn-icon" onClick={discard} aria-label="إلغاء التسجيل" disabled={phase === "sending"}><Trash2 size={18} /></button>
    {phase === "recording" && <><span className="rec-dot" aria-hidden="true" /><span className="num" aria-live="off">{mm}</span><span className="waveform" aria-hidden="true">{levels.map((level, index) => <i key={index} style={{ height: `${Math.max(8, level * 100)}%` }} />)}</span><span className="subtle">حتى {MAX_VOICE_SECONDS} ثانية</span><button type="button" className="btn btn-secondary btn-icon" onClick={() => void stop()} aria-label="إيقاف التسجيل"><Square size={16} /></button></>}
    {(phase === "preview" || phase === "sending") && url && <><audio src={url} controls preload="metadata" className="grow" aria-label="الاستماع قبل الإرسال" /><button type="button" className="btn btn-primary btn-icon" onClick={() => void send()} disabled={disabled || phase === "sending"} aria-busy={phase === "sending"} aria-label="تشفير وإرسال"><Send size={18} /></button></>}
    {phase === "idle" && <><span className="grow subtle">{error ?? "جارٍ طلب إذن الميكروفون…"}</span>{error && <button type="button" className="btn btn-secondary btn-sm" onClick={() => void start()}><Mic size={14} aria-hidden="true" />إعادة المحاولة</button>}</>}
    {error && phase !== "idle" && <span className="field-error" role="alert">{error}</span>}
  </div>;
}

/** Inline player with pause/resume, seeking and speed; the source is a short-lived blob URL of decrypted audio. */
export function VoicePlayer({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false); const [time, setTime] = useState(0); const [duration, setDuration] = useState(0); const [rate, setRate] = useState(1);
  const fmt = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  return <div className="voice-player">
    <audio ref={audio} src={src} preload="metadata" onLoadedMetadata={event => setDuration(event.currentTarget.duration || 0)} onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    <button type="button" className="btn btn-primary btn-icon btn-sm" onClick={() => { const el = audio.current; if (!el) return; if (el.paused) void el.play(); else el.pause(); }} aria-label={playing ? "إيقاف مؤقت" : "تشغيل"}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
    <input type="range" min={0} max={duration || 0} step={0.1} value={time} onChange={event => { if (audio.current) audio.current.currentTime = Number(event.target.value); }} aria-label="موضع التشغيل" className="grow" />
    <span className="num subtle">{fmt(time)} / {fmt(duration)}</span>
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(next); if (audio.current) audio.current.playbackRate = next; }} aria-label="سرعة التشغيل">{rate}×</button>
  </div>;
}
