import { describe, expect, it } from "vitest";
import { taskView } from "../src/tasks/view";
import { pcmToWav } from "../src/e2ee/voice";
import { sniffFile } from "../src/e2ee/protocol";
const items = [{ id: "a", publicReference: "T-2", phase: 2, priority: 1, dueAt: "2026-12-31T12:00:00Z", revision: 1 }, { id: "b", publicReference: "T-10", phase: 4, priority: 4, dueAt: "2026-12-30T12:00:00Z", revision: 1 }, { id: "c", publicReference: "T-1", phase: 1, priority: 3, dueAt: "2027-01-01T12:00:00Z", revision: 1 }];
const base = { query: "", priority: "", overdueOnly: false, sort: "due-asc" as const };
describe("bounded task view", () => {
  it("sorts a copied loaded page without changing its cursor/source order", () => { expect(taskView(items, {}, { ...base, sort: "priority-desc" }).map(item => item.id)).toEqual(["b", "c", "a"]); expect(items.map(item => item.id)).toEqual(["a", "b", "c"]); expect(taskView(items, {}, { ...base, sort: "reference" }).map(item => item.id)).toEqual(["c", "a", "b"]); });
  it("searches only available references/decrypted titles with Arabic normalization", () => { expect(taskView(items, { a: "مُتابَعة" }, { ...base, query: "متابعة" }).map(item => item.id)).toEqual(["a"]); expect(taskView(items, {}, { ...base, query: "متابعة" })).toEqual([]); });
  it("filters priority and overdue metadata without treating closed tasks as overdue", () => { expect(taskView(items, {}, { ...base, priority: "3" }).map(item => item.id)).toEqual(["c"]); expect(taskView(items, {}, { ...base, overdueOnly: true }, Date.parse("2026-12-31T13:00:00Z")).map(item => item.id)).toEqual(["a"]); });
});
describe("real bounded PCM WAV encoder", () => {
  it("creates actual RIFF/PCM WAV bytes, clamps samples and uses correct sample-rate/length", () => { const bytes = pcmToWav(new Float32Array([-2, 0, 2]), 48000); const view = new DataView(bytes); expect(sniffFile(new Uint8Array(bytes))).toBe("audio/wav"); expect(bytes.byteLength).toBe(50); expect(view.getUint32(24, true)).toBe(48000); expect(view.getUint32(40, true)).toBe(6); expect(view.getInt16(44, true)).toBe(-32768); expect(view.getInt16(48, true)).toBe(32767); });
  it("rejects empty, nonfinite, unsupported-rate and overlong audio rather than inventing a recording", () => { expect(() => pcmToWav(new Float32Array(), 48000)).toThrow(); expect(() => pcmToWav(new Float32Array([NaN]), 48000)).toThrow(); expect(() => pcmToWav(new Float32Array([0]), 96000)).toThrow(); expect(() => pcmToWav(new Float32Array(8000 * 60 + 1), 8000)).toThrow(); });
});
