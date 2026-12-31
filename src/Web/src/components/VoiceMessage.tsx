import { useEffect, useRef, useState, type FormEvent } from "react";
import type { EncryptedEngine } from "../e2ee/engine";
import { MAX_VOICE_SECONDS, microphoneAllowed } from "../e2ee/voice";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
type Capture = { stream: MediaStream; context: AudioContext; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; gain: GainNode; chunks: Float32Array[]; samples: number; timer: ReturnType<typeof setInterval> };
export function VoiceMessage({ engine, taskId, refresh }: { engine: EncryptedEngine; taskId: string; refresh: () => void }) {
  const capture = useRef<Capture | null>(null); const mounted = useRef(true); const [recording, setRecording] = useState(false); const [seconds, setSeconds] = useState(0); const [file, setFile] = useState<File | null>(null); const [error, setError] = useState(false); const mutation = useMutation(); const ids = useRef<{ file: string; message: string } | null>(null);
  const mayRecord = microphoneAllowed(document) && Boolean(navigator.mediaDevices?.getUserMedia) && typeof AudioContext !== "undefined";
  function release(value: Capture) { clearInterval(value.timer); value.processor.onaudioprocess = null; value.source.disconnect(); value.processor.disconnect(); value.gain.disconnect(); value.stream.getTracks().forEach(track => track.stop()); void value.context.close().catch(() => {}); }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; const value = capture.current; capture.current = null; if (value) { release(value); value.chunks.forEach(chunk => chunk.fill(0)); } }; }, []);
  async function stop() {
    const value = capture.current; if (!value) return; capture.current = null; release(value); setRecording(false);
    try { const samples = new Float32Array(value.samples); let offset = 0; for (const chunk of value.chunks) { samples.set(chunk, offset); offset += chunk.length; chunk.fill(0); } value.chunks.length = 0;
      const result = await engine.worker.operational<{ bytes: ArrayBuffer }>({ op: "voice.encode", samples: samples.buffer, sampleRate: value.context.sampleRate });
      if (mounted.current) setFile(new File([result.bytes], `voice-${crypto.randomUUID()}.wav`, { type: "audio/wav" })); new Uint8Array(result.bytes).fill(0);
    } catch { if (mounted.current) setError(true); }
  }
  async function start() {
    if (!mayRecord || capture.current || file || mutation.pending) return; setError(false); let stream: MediaStream | null = null; let context: AudioContext | null = null;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false }); if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      context = new AudioContext({ sampleRate: 48000 }); await context.resume(); if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); await context.close(); return; } const source = context.createMediaStreamSource(stream); const processor = context.createScriptProcessor(4096, 1, 1); const gain = context.createGain(); gain.gain.value = 0; const rate = context.sampleRate;
      if (rate < 8000 || rate > 48000) throw new Error("Unsupported bounded audio sample rate");
      let elapsed = 0; const value: Capture = { stream, context, source, processor, gain, chunks: [], samples: 0, timer: setInterval(() => { elapsed++; if (mounted.current) setSeconds(elapsed); if (elapsed >= MAX_VOICE_SECONDS) void stop(); }, 1000) }; capture.current = value; setSeconds(0); setRecording(true);
      processor.onaudioprocess = event => { if (capture.current !== value) return; const input = event.inputBuffer.getChannelData(0); const count = Math.min(input.length, rate * MAX_VOICE_SECONDS - value.samples); if (count > 0) { value.chunks.push(input.slice(0, count)); value.samples += count; } if (value.samples >= rate * MAX_VOICE_SECONDS) void stop(); };
      source.connect(processor); processor.connect(gain); gain.connect(context.destination);
    } catch { stream?.getTracks().forEach(track => track.stop()); void context?.close().catch(() => {}); if (mounted.current) { setError(true); setRecording(false); } }
  }
  async function send(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!file) return; const caption = String(new FormData(event.currentTarget).get("voiceCaption") || "رسالة صوتية"); const form = event.currentTarget;
    await mutation.run(async () => { const current = ids.current ??= { file: crypto.randomUUID(), message: crypto.randomUUID() }; const attachment = await engine.attach(taskId, "CHAT", current.file, file); await engine.send({ type: "chat.message", taskId, channel: "CHAT", messageId: current.message, text: caption, replyTo: null, attachment }); ids.current = null; setFile(null); form.reset(); refresh(); });
  }
  return <section className="voice-message"><h3>رسالة صوتية مشفّرة</h3><p>تسجيل بحد 60 ثانية وتحويل WAV داخل العامل، ثم TMA2 ومفتاح المرفق داخل MLS. لا يُرفع الصوت واضحاً ولا يُشغّل تلقائياً. الرفع من ملف WAV/OGG/MP3 متاح مستقلاً عن الميكروفون.</p>
    {mayRecord ? <div className="actions">{recording ? <button className="outline" type="button" onClick={() => void stop()}>إيقاف التسجيل ({seconds}/{MAX_VOICE_SECONDS} ثانية)</button> : <button className="outline" type="button" disabled={mutation.pending || Boolean(file)} onClick={() => void start()}>بدء تسجيل الميكروفون بموافقتي</button>}</div> : <p className="capability">سياسة أذونات الخادم لا تسمح بالميكروفون أو أن واجهته غير مدعومة. لم يُطلب الإذن ولم تُتجاوز السياسة؛ يلزم اعتماد microphone=(self) من الخادم لتفعيل التسجيل.</p>}
    {error && <p className="error" role="alert">تعذر التسجيل أو ترميز الصوت؛ لم يُرفع صوت واضح ولم تُحفظ مادة تسجيل في التخزين المحلي.</p>}
    <form onSubmit={send}><fieldset className="form-grid" disabled={mutation.pending || recording}><label>ملف صوت معتمد<input type="file" accept="audio/wav,audio/ogg,audio/mpeg" disabled={Boolean(file)} onChange={event => { const selected = event.target.files?.[0]; if (selected) setFile(selected); }} /></label><label>تعليق مشفّر<input name="voiceCaption" maxLength={1000} /></label>{file && <p role="status">مادة صوتية في الذاكرة: {file.name} · {file.size} بايت</p>}<button className="primary" disabled={!file}>تشفير وإرسال المادة الصوتية</button></fieldset></form><MutationState {...mutation} />
  </section>;
}
