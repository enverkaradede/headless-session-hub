import { describe, expect, it } from "vitest";
import { awaitsReview, canMarkDone, pendingForOwner, runResult, sessionLabel, sessionTone, waitsForOwner } from "./review";

describe("sessionTone", () => {
  it("pulses green while working, whatever the review state", () => {
    expect(sessionTone({ status: "running", needsReview: false })).toBe("working");
    expect(sessionTone({ status: "running", needsReview: true })).toBe("working");
  });

  it("keeps a finished turn a steady green until the owner marks it done, then grey", () => {
    expect(sessionTone({ status: "done", needsReview: true })).toBe("review");
    expect(sessionTone({ status: "idle", needsReview: true })).toBe("review");
    expect(sessionTone({ status: "done", needsReview: false })).toBe("idle");
  });

  it("keeps a question its beacon colour until set aside, then grey", () => {
    expect(sessionTone({ status: "waiting_input", needsReview: true })).toBe("attention");
    expect(sessionTone({ status: "waiting_input", needsReview: false })).toBe("idle");
    expect(sessionTone({ status: "error", needsReview: true })).toBe("error");
    expect(sessionTone({ status: "error", needsReview: false })).toBe("idle");
  });

  it("falls back to the old colours for an engine that knows no review", () => {
    expect(sessionTone({ status: "waiting_permission" })).toBe("attention");
    expect(sessionTone({ status: "error" })).toBe("error");
    expect(sessionTone({ status: "done" })).toBe("idle");
  });

  it("offers no Tamamlandı to an engine that cannot take it, but keeps its waiting sessions out of the archive", () => {
    expect(canMarkDone({ status: "waiting_input" })).toBe(false);
    expect(pendingForOwner({ status: "waiting_input" })).toBe(true);
  });
});

describe("review state", () => {
  it("labels a turn to look at İncele and leaves questions and errors their own label", () => {
    expect(sessionLabel({ status: "done", needsReview: true })).toBe("İncele");
    expect(sessionLabel({ status: "done", needsReview: false })).toBe("Bitti");
    expect(sessionLabel({ status: "waiting_input", needsReview: true })).toBe("Cevabını bekliyor");
    expect(sessionLabel({ status: "error", needsReview: true })).toBe("Hata");
  });

  it("counts only unset-aside questions as waiting, and only quiet turns as to review", () => {
    expect(waitsForOwner({ status: "waiting_input", needsReview: true })).toBe(true);
    expect(waitsForOwner({ status: "waiting_input", needsReview: false })).toBe(false);
    expect(awaitsReview({ status: "done", needsReview: true })).toBe(true);
    expect(awaitsReview({ status: "waiting_input", needsReview: true })).toBe(false);
    expect(awaitsReview({ status: "running", needsReview: true })).toBe(false);
    // An unseen error is found with the turns to review, and keeps its own label.
    expect(awaitsReview({ status: "error", needsReview: true })).toBe(true);
  });

  it("offers Tamamlandı for anything pending that is not at work", () => {
    expect(canMarkDone({ status: "waiting_permission", needsReview: true })).toBe(true);
    expect(canMarkDone({ status: "error", needsReview: true })).toBe(true);
    expect(canMarkDone({ status: "running", needsReview: true })).toBe(false);
    expect(canMarkDone({ status: "done", needsReview: false })).toBe(false);
  });
});

describe("runResult", () => {
  it("reads the result the QA skills put at the start of their last message", () => {
    expect(runResult("RESULT: blocked | Next'te FE çalışıyor ama BE 400 dönüyor")).toBe("blocked");
    expect(runResult("RESULT #30853: pass | Next'te CVP alanı")).toBe("pass");
    expect(runResult("RESULT: fail | PR !27867'nin üç değişikliği")).toBe("fail");
    expect(runResult("**RESULT:** skipped | #31195 için canlı test yok")).toBe("skipped");
    expect(runResult("result: PASS")).toBe("pass");
  });

  it("finds none in other messages", () => {
    expect(runResult(null)).toBeNull();
    expect(runResult("#31636 Dev Closed'a çekildi. RESULT: pass")).toBeNull();
    expect(runResult("RESULT: passing soon")).toBeNull();
    expect(runResult("RESULTS: pass")).toBeNull();
  });
});
