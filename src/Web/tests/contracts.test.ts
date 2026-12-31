import { describe, expect, it } from "vitest";
import { parseSession, parseTaskPage, taskPath } from "../src/api/contracts";
import { parseDashboard } from "../src/pages/DashboardPage";
import { routeFor } from "../src/routing";
import { ApiClient, ApiError, errorMessage } from "../src/api/client";

const task = { id: "bb05ca14-83bb-4c7a-86c6-5ad203efbd32", publicReference: "T-2026-12", phase: 2, priority: 3, dueAt: "2026-12-31T12:00:00Z", revision: 4 };
describe("public API contracts", () => {
  it("projects only public task metadata", () => { expect(parseTaskPage({ items: [{ ...task, encryptedPayload: "never render", title: "sensitive" }], nextCursor: null })).toEqual({ items: [task], nextCursor: null }); });
  it("accepts an explicitly empty page", () => { expect(parseTaskPage({ items: [], nextCursor: null }).items).toEqual([]); });
  it.each([[], { items: [] }, { items: [task, task], nextCursor: null }, { items: [{ ...task, phase: 6 }], nextCursor: null }, { items: [{ ...task, priority: 0 }], nextCursor: null }, { items: [{ ...task, revision: 1.1 }], nextCursor: null }, { items: [{ ...task, dueAt: "tomorrow" }], nextCursor: null }, { items: Array.from({ length: 51 }, () => task), nextCursor: null }, { items: [], nextCursor: { afterDueAt: task.dueAt, afterId: task.id } }])("rejects invalid task responses %#", value => { expect(() => parseTaskPage(value)).toThrow(ApiError); });
  it("encodes cursor values and numeric phase", () => {
    const page = parseTaskPage({ items: [task], nextCursor: { dueAt: task.dueAt, id: task.id } });
    const path = taskPath("2", page.nextCursor);
    const query = new URL(path, "https://example.org").searchParams;
    expect(query.get("limit")).toBe("50"); expect(query.get("phase")).toBe("2"); expect(query.get("afterDueAt")).toBe(task.dueAt); expect(query.get("afterId")).toBe(task.id);
  });
  it("rejects unsupported phase filters", () => { expect(() => taskPath("Active", null)).toThrow(); });
  it("validates cookie session and known roles", () => { expect(parseSession({ userId: "u", deviceId: "d", sessionId: "s", role: "manager", accessToken: "discard" })).toEqual({ userId: "u", deviceId: "d", sessionId: "s", role: "manager" }); expect(() => parseSession({ userId: "u", deviceId: "d", sessionId: "s", role: "admin" })).toThrow(); });
  it("validates all six dashboard counts, including zero", () => { const counts = { active: 0, dueToday: 2, overdue: 1, awaitingReview: 3, awaitingReceipt: 4, urgentObstacles: 2 }; expect(parseDashboard(counts)).toEqual(counts); expect(() => parseDashboard({ ...counts, urgentObstacles: undefined })).toThrow(); expect(() => parseDashboard({ ...counts, awaitingReceipt: -1 })).toThrow(); expect(() => parseDashboard({ active: "0" })).toThrow(); });
  it("distinguishes real routes and unknown paths", () => { expect(routeFor("/")).toBe("/dashboard"); expect(routeFor("/tasks")).toBe("/tasks"); expect(routeFor("/expenses")).toBe("not-found"); });
  it.each(["https://evil.example/api/v1/tasks", "//evil.example/api/v1/tasks", "/api/v1/\\evil", "/api/v1/tasks#fragment", "/api/v1/../../secret", "/api/v1/%2e%2e/%2e%2e/secret", "/tasks"])("rejects unsafe API paths before network access: %s", async path => { await expect(new ApiClient("https://example.org").request(path)).rejects.toThrow(); });
  it("gives actionable network and expired-session errors without leaking server internals", () => { expect(errorMessage(new Error("secret internal failure"))).not.toContain("secret"); expect(errorMessage(new ApiError(401, "secret"))).toContain("الجلسة"); });
});
