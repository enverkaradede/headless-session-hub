import { describe, expect, it } from "vitest";
import { CONFIRM_GUARD_MS, isDeliberateConfirm } from "./confirm";

describe("isDeliberateConfirm", () => {
  const armedAt = 10_000;

  it("rejects the second click of a double-click, whatever its timing", () => {
    expect(isDeliberateConfirm({ armedAt, now: armedAt + 2_000, clickCount: 2 })).toBe(false);
  });

  it("rejects a confirm that comes faster than a person reads the armed button", () => {
    expect(isDeliberateConfirm({ armedAt, now: armedAt + CONFIRM_GUARD_MS - 1, clickCount: 1 })).toBe(false);
  });

  it("accepts a separate click once the guard has passed", () => {
    expect(isDeliberateConfirm({ armedAt, now: armedAt + CONFIRM_GUARD_MS, clickCount: 1 })).toBe(true);
  });

  it("accepts keyboard activation, which reports no click count", () => {
    expect(isDeliberateConfirm({ armedAt, now: armedAt + CONFIRM_GUARD_MS, clickCount: 0 })).toBe(true);
  });
});
