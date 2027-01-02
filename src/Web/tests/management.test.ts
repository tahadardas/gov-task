import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { enrollmentFields, parseDevices, parseReminders, parseUsers, validUuid, validateDevicePublicKey } from "../src/api/management";
import { bytesToBase64 } from "../src/auth/device";
import { requestPolicy } from "../src/api/client";
import { reminderRequest } from "../src/pages/TaskDetailPage";
import { parseReport, reportFields, reportPath } from "../src/pages/ReportsPage";
import { routeFor } from "../src/routing";
const id = "ca25be07-cce3-42b0-a5c9-424b4c24f83b";
const user = { id, userName: "test-user", displayName: "Test User", role: "employee", enabled: true, revision: 1 };
describe("management and mutation safety", () => {
  it("projects public users without carrying any secret fields", () => { expect(parseUsers({ items: [{ ...user, password: "not public", totpSecret: "not public" }] })).toEqual([user]); });
  it.each([{ items: [{ ...user, role: "admin" }] }, { items: [{ ...user, enabled: "true" }] }, { items: [{ ...user, revision: 1.5 }] }, { items: [user, user] }])("rejects invalid users %#", value => { expect(() => parseUsers(value)).toThrow(); });
  it("validates device flags, UUIDs and bounded inventory metadata", () => { expect(parseDevices({ items: [{ id, userId: id, approved: true, revoked: false, managed: false, publicKey: "ignored" }] })).toEqual([{ id, userId: id, approved: true, revoked: false, managed: false, platform: "unknown", deviceType: "unknown", manufacturer: null, model: null, osName: null, osVersion: null, appVersion: null, browserName: null, browserVersion: null, lastSeenAt: null, metadataUpdatedAt: null }]); expect(() => parseDevices({ items: [{ id, userId: id, approved: "yes", revoked: false, managed: false }] })).toThrow(); expect(validUuid("00000000-0000-0000-0000-000000000000")).toBe(false); });
  it("enrollment requires explicit secrets, role and device, with no defaults", () => {
    const data = new FormData();
    expect(() => enrollmentFields(data)).toThrow();
    for (const [key, value] of Object.entries({ userName: "test-user", displayName: "Test User", password: "test password only", role: "employee", totpSecret: "a".repeat(32), deviceId: id, devicePublicKey: "validated separately" })) data.set(key, value);
    expect(enrollmentFields(data).totpSecret).toBe("A".repeat(32));
    data.set("totpSecret", "A".repeat(31)); expect(() => enrollmentFields(data)).toThrow();
    data.set("totpSecret", "A".repeat(32)); data.set("role", "admin"); expect(() => enrollmentFields(data)).toThrow();
  });
  it("accepts a real P-256 SPKI and rejects private keys/wrong curves", async () => {
    const p256 = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    await expect(validateDevicePublicKey(bytesToBase64(new Uint8Array(await webcrypto.subtle.exportKey("spki", p256.publicKey))))).resolves.toBeUndefined();
    await expect(validateDevicePublicKey(bytesToBase64(new Uint8Array(await webcrypto.subtle.exportKey("pkcs8", p256.privateKey))))).rejects.toThrow();
    const p384 = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-384" }, true, ["sign", "verify"]);
    await expect(validateDevicePublicKey(bytesToBase64(new Uint8Array(await webcrypto.subtle.exportKey("spki", p384.publicKey))))).rejects.toThrow();
    await expect(validateDevicePublicKey("plaintext")).rejects.toThrow();
  });
  it.each(["POST", "PUT", "DELETE"] as const)("requires CSRF and secure same-origin policy for %s", method => {
    expect(() => requestPolicy(method, { enabled: false })).toThrow();
    const init = requestPolicy(method, { enabled: false }, "real-token-shaped-test-value");
    expect(init.headers).toMatchObject({ "X-CSRF-Token": "real-token-shaped-test-value", "Content-Type": "application/json" });
    expect(init.credentials).toBe("same-origin"); expect(init.cache).toBe("no-store"); expect(init.redirect).toBe("error"); expect(init.body).toBe('{"enabled":false}');
  });
  it("never emits GET bodies and does not fabricate a DELETE body", () => { expect(requestPolicy("GET", { secret: "not sent" }).body).toBeUndefined(); expect(requestPolicy("DELETE", undefined, "token").body).toBeUndefined(); });
  it("recognizes only strict UUID detail routes and management routes", () => { for (const path of ["/users", "/devices", "/calendar", "/reports", `/tasks/${id}`]) expect(routeFor(path)).toBe(path); expect(routeFor("/tasks/../../users")).toBe("not-found"); expect(routeFor("/tasks/not-a-uuid")).toBe("not-found"); });
});
describe("reminder and report metadata", () => {
  it("generates a real ISO scheduled reminder and rejects past/invalid dates", () => { expect(reminderRequest("2027-01-01T12:00:00Z", id, Date.parse("2026-12-31T00:00:00Z"))).toEqual({ id, runAt: "2027-01-01T12:00:00.000Z", kind: "scheduled" }); expect(() => reminderRequest("invalid", id)).toThrow(); expect(() => reminderRequest("2020-01-01T00:00:00Z", id)).toThrow(); });
  it("validates reminders without exposing uncontracted text", () => { const item = { id, kind: "scheduled", runAt: "2027-01-01T12:00:00Z", completed: false, cancelled: false }; expect(parseReminders({ items: [{ ...item, note: "ignored" }] })).toEqual([item]); expect(() => parseReminders({ items: [{ ...item, completed: "no" }] })).toThrow(); });
  it("validates every report count and ordered interval", () => { const counts = Object.fromEntries(reportFields.map(([key]) => [key, 0])); const data = { period: "daily", start: "2026-12-31T00:00:00Z", end: "2027-01-01T00:00:00Z", ...counts }; expect(parseReport(data).counts).toEqual(counts); expect(() => parseReport({ ...data, closing: -1 })).toThrow(); expect(() => parseReport({ ...data, end: data.start })).toThrow(); });
  it("encodes an explicit UTC reference date and period", () => { const query = new URL(reportPath("weekly", "2026-12-31"), "https://example.org").searchParams; expect(query.get("at")).toBe("2026-12-31T12:00:00Z"); expect(query.get("period")).toBe("weekly"); expect(() => reportPath("yearly", "2026-12-31")).toThrow(); expect(() => reportPath("daily", "2026-02-30")).toThrow(); });
});
