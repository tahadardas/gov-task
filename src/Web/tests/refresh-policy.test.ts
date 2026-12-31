import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api/client";
import { CryptoOperationError } from "../src/crypto/errors";
import { retainVerifiedSnapshot } from "../src/e2ee/refresh-policy";

describe("verified channel refresh snapshot policy", () => {
  it("retains the previous verified view during rate limiting or unavailable transport", () => {
    expect(retainVerifiedSnapshot(new ApiError(429, "rate limit"))).toBe(true);
    expect(retainVerifiedSnapshot(new ApiError(503, "unavailable"))).toBe(true);
    expect(retainVerifiedSnapshot(new TypeError("Failed to fetch"))).toBe(true);
  });
  it("clears it on authorization, missing scope, or uncertain revision", () => {
    for (const status of [400, 401, 403, 404, 409]) expect(retainVerifiedSnapshot(new ApiError(status, "rejected"))).toBe(false);
  });
  it("does not treat crypto verification failures as transport outages", () => {
    expect(retainVerifiedSnapshot(new CryptoOperationError("membership_required"))).toBe(false);
    expect(retainVerifiedSnapshot(new CryptoOperationError("crypto_rejected"))).toBe(false);
    expect(retainVerifiedSnapshot(new Error("invalid domain proof"))).toBe(false);
  });
});
