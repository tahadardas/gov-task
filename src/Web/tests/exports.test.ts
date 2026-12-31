import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { crc32, reportPdf, reportXlsx } from "../src/reports/export";
const report = { period: "daily", start: "2026-12-31T00:00:00Z", end: "2027-01-01T00:00:00Z", counts: { opening: 0, newTasks: 1, closed: 0, cancelled: 0, closing: 1, due: 1, overdue: 0, unacknowledged: 1, openObstacles: 0 } };
describe("real local report files", () => {
  it("writes real OOXML ZIP with inline strings, numeric cells, no formulas or macros", () => { const bytes = reportXlsx(report); expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(0x04034b50); const text = new TextDecoder().decode(bytes); expect(text).toContain("[Content_Types].xml"); expect(text).toContain("xl/worksheets/sheet1.xml"); expect(text).toContain('<c r="B5"><v>1</v></c>'); expect(text).not.toContain("<f>"); expect(text).not.toContain("vbaProject"); expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926); });
  it("creates a parseable PDF with the actual licensed Arabic font, not a renamed text blob", async () => { const font = new Uint8Array(readFileSync(fileURLToPath(new URL("../../../design/fonts/NotoSansArabic.ttf", import.meta.url)))); const license = readFileSync(fileURLToPath(new URL("../public/fonts/OFL.txt", import.meta.url)), "utf8"); const bytes = await reportPdf(report, font, license); expect(new TextDecoder().decode(bytes.subarray(0,5))).toBe("%PDF-"); const parsed = await PDFDocument.load(bytes); expect(parsed.getPageCount()).toBe(1); expect(parsed.getTitle()).toContain("تقرير"); }, 15000);
});
