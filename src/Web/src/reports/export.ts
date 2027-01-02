import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontUrl from "../../../../design/fonts/NotoSansArabic.ttf?url";
export type ReportSection = { title: string; rows: [string, string | number][] };
export type ReportMeta = { title: string; periodLabel: string; range: string; issuedAt: string; issuedBy: string; classification: string; filters: string; sections: ReportSection[]; logo?: Uint8Array };
export type ReportExport = { period: string; start: string; end: string; counts: Record<string, number>; meta?: ReportMeta };
const labels: Record<string, string> = { opening: "رصيد البداية", newTasks: "مهمات جديدة", closed: "مغلقة", cancelled: "ملغاة", closing: "رصيد النهاية", due: "مستحقة", overdue: "متأخرة", unacknowledged: "غير مستلمة", openObstacles: "عوائق مفتوحة" };
const text = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
const encoder = new TextEncoder();
function validate(report: ReportExport) { if (!["daily", "weekly", "monthly"].includes(report.period) || !Number.isFinite(Date.parse(report.start)) || !Number.isFinite(Date.parse(report.end)) || !Object.keys(labels).every(key => Number.isSafeInteger(report.counts[key]) && report.counts[key] >= 0)) throw new Error("Validated report metadata required before file generation"); }
export function crc32(data: Uint8Array): number { let crc = 0xffffffff; for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1; } return (crc ^ 0xffffffff) >>> 0; }
/** Fixed OOXML parts only, stored ZIP; no formula cells, macros, templates, or untrusted ZIP parsing. */
export function reportXlsx(report: ReportExport): Uint8Array<ArrayBuffer> {
  validate(report);
  const rows: [string, string | number][] = [["الفترة", report.period], ["البداية", report.start], ["النهاية غير المشمولة", report.end], ...Object.entries(labels).map(([key, label]): [string, number] => [label, report.counts[key]]), ...(report.meta ? [["", ""] as [string, string], ["صادر عن", report.meta.issuedBy] as [string, string], ["تاريخ الإصدار", report.meta.issuedAt] as [string, string], ["درجة السرية", report.meta.classification] as [string, string], ["المرشحات", report.meta.filters] as [string, string], ...report.meta.sections.flatMap(section => [["", ""] as [string, string], [section.title, ""] as [string, string], ...section.rows])] : [])];
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetData>${rows.map(([label, value], i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${text(label)}</t></is></c>${typeof value === "number" ? `<c r="B${i + 1}"><v>${value}</v></c>` : `<c r="B${i + 1}" t="inlineStr"><is><t>${text(value)}</t></is></c>`}</row>`).join("")}</sheetData></worksheet>`;
  const files = [
    ["[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ["xl/workbook.xml", '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="التقرير" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ["xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ["xl/worksheets/sheet1.xml", sheet]
  ];
  const local: Uint8Array[] = []; const directory: Uint8Array[] = []; let offset = 0;
  for (const [name, contents] of files) { const path = encoder.encode(name); const data = encoder.encode(contents); const crc = crc32(data); const header = new Uint8Array(30 + path.length); const view = new DataView(header.buffer); view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true); view.setUint32(14, crc, true); view.setUint32(18, data.length, true); view.setUint32(22, data.length, true); view.setUint16(26, path.length, true); header.set(path, 30); local.push(header, data); const central = new Uint8Array(46 + path.length); const cv = new DataView(central.buffer); cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, path.length, true); cv.setUint32(42, offset, true); central.set(path, 46); directory.push(central); offset += header.length + data.length; }
  const end = new Uint8Array(22); const ev = new DataView(end.buffer); ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, directory.reduce((sum, entry) => sum + entry.length, 0), true); ev.setUint32(16, offset, true); const parts = [...local, ...directory, end]; const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let cursor = 0; for (const part of parts) { result.set(part, cursor); cursor += part.length; } return result;
}
const arabic = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
/**
 * Minimal bidi for RTL labels: Arabic runs are shaped by fontkit; Latin/number runs keep their internal order; runs flow right-to-left.
 * Following UBA rule N1, neutrals next to numbers resolve to the RTL paragraph, except tight separators inside one token (T-2027-000123, 12:00).
 */
export function bidiRuns(value: string): string[] {
  const chars = [...value]; const runs: string[] = []; let i = 0;
  const kind = (c: string) => arabic.test(c) ? "R" : /[A-Za-z]/.test(c) ? "L" : /[0-9]/.test(c) ? "D" : "N";
  while (i < chars.length) {
    if (kind(chars[i]) === "L" || kind(chars[i]) === "D") {
      let j = i + 1;
      while (j < chars.length) {
        const k = kind(chars[j]); if (k === "L" || k === "D") { j++; continue; }
        if (k !== "N") break;
        let n = j; while (n < chars.length && kind(chars[n]) === "N") n++;
        const gap = chars.slice(j, n).join(""); const before = kind(chars[j - 1]); const after = n < chars.length ? kind(chars[n]) : "R";
        const joins = (after === "L" || after === "D") && (before === "L" && after === "L" ? true : !/\s/.test(gap) && gap.length <= 2);
        if (!joins) break; j = n;
      }
      runs.push(chars.slice(i, j).join("")); i = j;
    } else {
      let j = i + 1; while (j < chars.length && kind(chars[j]) !== "L" && kind(chars[j]) !== "D") j++;
      runs.push(chars.slice(i, j).join("")); i = j;
    }
  }
  return runs;
}

export async function reportPdf(report: ReportExport, fontBytes: Uint8Array, license: string): Promise<Uint8Array<ArrayBuffer>> {
  validate(report);
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); const font = await doc.embedFont(fontBytes, { subset: true });
  const forest = rgb(0, 38 / 255, 35 / 255); const gold = rgb(185 / 255, 167 / 255, 121 / 255); const ink = rgb(22 / 255, 22 / 255, 22 / 255); const muted = rgb(79 / 255, 76 / 255, 77 / 255); const line = rgb(218 / 255, 213 / 255, 200 / 255); const zebra = rgb(245 / 255, 243 / 255, 236 / 255);
  const meta: ReportMeta = report.meta ?? { title: "تقرير منظومة المهمات", periodLabel: report.period, range: `${report.start} — ${report.end}`, issuedAt: new Date().toISOString(), issuedBy: "—", classification: "للاستخدام الرسمي", filters: "بلا مرشحات", sections: [] };
  const sections: ReportSection[] = [{ title: "المؤشرات الرئيسية", rows: Object.entries(labels).map(([key, label]) => [label, report.counts[key]]) }, ...meta.sections];
  const logo = meta.logo ? await doc.embedPng(meta.logo) : null;
  const width = 595.28, height = 841.89, margin = 40, right = width - margin;
  let page = doc.addPage([width, height]); let y = 0; const pages = [page];
  const rtl = (p: typeof page, value: string, x: number, yy: number, size: number, color = ink) => { let cursor = x; for (const run of bidiRuns(value)) { const w = font.widthOfTextAtSize(run, size); cursor -= w; p.drawText(run, { x: cursor, y: yy, font, size, color }); } return x - cursor; };
  const header = () => {
    page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: forest });
    if (logo) page.drawImage(logo, { x: right - 52, y: height - 80, width: 52, height: 52 * logo.height / logo.width });
    rtl(page, meta.title, right - (logo ? 64 : 0), height - 48, 18, rgb(1, 1, 1));
    rtl(page, `${meta.periodLabel} · ${meta.range}`, right - (logo ? 64 : 0), height - 72, 10, gold);
    page.drawText(meta.classification, { x: margin, y: height - 48, font, size: 10, color: gold });
    y = height - 120;
  };
  const ensure = (needed: number) => { if (y - needed < 70) { page = doc.addPage([width, height]); pages.push(page); header(); } };
  header();
  rtl(page, `صادر عن: ${meta.issuedBy}`, right, y, 10, muted); y -= 16;
  rtl(page, `تاريخ الإصدار: ${meta.issuedAt}`, right, y, 10, muted); y -= 16;
  rtl(page, `المرشحات: ${meta.filters}`, right, y, 10, muted); y -= 26;
  for (const section of sections) {
    ensure(60);
    rtl(page, section.title, right, y, 13, forest); y -= 8; page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 1.2, color: gold }); y -= 18;
    section.rows.forEach(([label, value], index) => {
      ensure(22);
      if (index % 2 === 0) page.drawRectangle({ x: margin, y: y - 6, width: right - margin, height: 20, color: zebra });
      rtl(page, label, right - 8, y, 11);
      const text = String(value); const w = bidiRuns(text).reduce((sum, run) => sum + font.widthOfTextAtSize(run, 11), 0); rtl(page, text, margin + 8 + w, y, 11, forest);
      y -= 20;
    });
    page.drawLine({ start: { x: margin, y: y + 12 }, end: { x: right, y: y + 12 }, thickness: 0.5, color: line }); y -= 16;
  }
  ensure(40); rtl(page, "بيانات وصفية ضمن صلاحيات المُصدِر. المبالغ المالية تُجمع على جهاز المُصدِر بعد فك التشفير، ولا تُرسل إلى الخادم.", right, y, 9, muted);
  pages.forEach((current, index) => { rtl(current, `صفحة ${index + 1} من ${pages.length}`, width / 2 + 30, 30, 9, muted); current.drawText(meta.classification, { x: margin, y: 30, font, size: 9, color: muted }); });
  await doc.attach(encoder.encode(license), "NotoSansArabic-OFL.txt", { mimeType: "text/plain", description: "SIL Open Font License for embedded Noto Sans Arabic" });
  doc.setTitle(meta.title.includes("تقرير") ? meta.title : `تقرير ${meta.title}`); doc.setCreator("Gov Task authenticated web client"); return new Uint8Array(await doc.save());
}
export async function loadExportFont(): Promise<{ bytes: Uint8Array; license: string }> {
  const [font, license] = await Promise.all([fetch(fontUrl, { cache: "force-cache" }), fetch("/fonts/OFL.txt", { cache: "force-cache" })]); if (!font.ok || !license.ok) throw new Error("Local licensed font unavailable"); const bytes = new Uint8Array(await font.arrayBuffer()); const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join(""); if (digest !== "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e") throw new Error("Verified local font mismatch"); return { bytes, license: await license.text() };
}
