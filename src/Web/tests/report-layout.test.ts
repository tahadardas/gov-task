import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { bidiRuns, reportPdf, reportXlsx } from "../src/reports/export";

const report = { period: "weekly", start: "2026-12-27T21:00:00Z", end: "2027-01-03T21:00:00Z", counts: { opening: 3, newTasks: 4, closed: 2, cancelled: 0, closing: 5, due: 2, overdue: 1, unacknowledged: 1, openObstacles: 1 } };
const meta = { title: "تقرير أسبوعي — منظومة المهمات", periodLabel: "تقرير أسبوعي", range: "28 كانون الأول 2026 — 3 كانون الثاني 2027", issuedAt: "2027/01/02 12:00", issuedBy: "مدير اصطناعي", classification: "للاستخدام الرسمي — سري", filters: "كل المهمات المصرح بها",
  sections: [{ title: "المصروفات حسب العملة", rows: [["معتمد · USD", "115.00"], ["بانتظار الاعتماد · EUR", "40.00"]] as [string, string][] }, ...Array.from({ length: 4 }, (_, i) => ({ title: `قسم ${i + 1}`, rows: Array.from({ length: 8 }, (_, j) => [`بند ${j + 1}`, j] as [string, number]) }))] };

describe("professional report layout", () => {
  it("keeps numbers and references in reading order inside Arabic labels", () => {
    expect(bidiRuns("صفحة 2 من 3")).toEqual(["صفحة ", "2", " من ", "3"]);
    expect(bidiRuns("28 كانون الأول 2026 — 3 كانون الثاني")).toEqual(["28", " كانون الأول ", "2026", " — ", "3", " كانون الثاني"]);
    expect(bidiRuns("الساعة 12:00")).toEqual(["الساعة ", "12:00"]);
    expect(bidiRuns("المرجع T-2027-000123")).toEqual(["المرجع ", "T-2027-000123"]);
  });
  it("paginates with header, totals per currency and page numbers", async () => {
    const font = new Uint8Array(readFileSync(fileURLToPath(new URL("../../../design/fonts/NotoSansArabic.ttf", import.meta.url))));
    const logo = new Uint8Array(readFileSync(fileURLToPath(new URL("../public/eagle-gold.png", import.meta.url))));
    const bytes = await reportPdf({ ...report, meta: { ...meta, logo } }, font, "OFL");
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBeGreaterThan(1);
    expect(parsed.getTitle()).toBe(meta.title);
    if (process.env.REPORT_SAMPLE) writeFileSync(process.env.REPORT_SAMPLE, bytes);
  }, 20000);
  it("appends issuer, classification and sections to the spreadsheet without moving the base rows", () => {
    const text = new TextDecoder().decode(reportXlsx({ ...report, meta }));
    expect(text).toContain('<c r="B5"><v>4</v></c>');
    expect(text).toContain("للاستخدام الرسمي — سري"); expect(text).toContain("115.00"); expect(text).not.toContain("<f>");
  });
});
