import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriorityLabel, TaskTable } from "../src/pages/TasksPage";
import { ErrorState, Loading } from "../src/components/States";
import { validatePayload } from "../src/e2ee/protocol";

describe("truthful metadata-only rendering", () => {
  it("renders urgency from priority separately from task phase", () => {
    const html = renderToStaticMarkup(<TaskTable page={{ items: [{ id: "id", publicReference: "test", phase: 4, priority: 3, dueAt: "2026-12-31T12:00:00Z", revision: 2 }], nextCursor: null }} />);
    expect(html).toContain("مغلقة"); expect(html).toContain("urgency-flag"); expect(html).toContain("مستقلة عن مرحلة المهمة");
    expect(renderToStaticMarkup(<PriorityLabel priority={1} />)).not.toContain("urgency-flag");
  });
  it("renders an empty state without demo rows", () => { const html = renderToStaticMarkup(<TaskTable page={{ items: [], nextCursor: null }} />); expect(html).toContain("لا توجد مهمات"); expect(html).not.toContain("<tr"); });
  it("escapes public references instead of interpreting HTML", () => { const html = renderToStaticMarkup(<TaskTable page={{ items: [{ id: "id", publicReference: "<script>alert(1)</script>", phase: 2, priority: 3, dueAt: "2026-12-31T12:00:00Z", revision: 2 }], nextCursor: null }} />); expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>"); expect(html).not.toContain("button"); });
  it("rejects unbound sensitive payloads rather than rendering unchecked plaintext", () => { expect(() => validatePayload({ type: "task.details", title: "untrusted plaintext" }, "task", "WORK", "message")).toThrow(); });
  it("uses accessible loading and retry error states", () => { expect(renderToStaticMarkup(<Loading />)).toContain('role="status"'); const html = renderToStaticMarkup(<ErrorState error={new Error("network")} retry={() => {}} />); expect(html).toContain('role="alert"'); expect(html).toContain("إعادة المحاولة"); });
});
