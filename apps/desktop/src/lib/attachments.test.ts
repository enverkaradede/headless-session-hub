import { describe, expect, it } from "vitest";
import { attachmentProblem, attachmentType, formatBytes, pastedName, pastedPaths } from "./attachments";

const MB = 1024 * 1024;

describe("attachmentType", () => {
  it("takes screenshots and images by their type", () => {
    expect(attachmentType("shot.png", "image/png")).toBe("image/png");
    expect(attachmentType("photo.JPG", "image/jpeg")).toBe("image/jpeg");
  });

  it("takes PDFs, also when the browser leaves the type empty", () => {
    expect(attachmentType("spec.pdf", "application/pdf")).toBe("application/pdf");
    expect(attachmentType("spec.pdf", "")).toBe("application/pdf");
  });

  it("takes text, logs, data and code files as text", () => {
    expect(attachmentType("notes.txt", "text/plain")).toBe("text/plain");
    expect(attachmentType("trace.har", "")).toBe("text/plain");
    expect(attachmentType("data.json", "application/json")).toBe("text/plain");
    expect(attachmentType("Login.test.ts", "video/mp2t")).toBe("text/plain");
  });

  it("refuses what a session cannot read", () => {
    expect(attachmentType("report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBeNull();
    expect(attachmentType("logs.zip", "application/zip")).toBeNull();
    expect(attachmentType("icon.svg", "image/svg+xml")).toBeNull();
  });
});

describe("attachmentProblem", () => {
  it("accepts a file within every limit", () => {
    expect(attachmentProblem({ name: "a.png", size: MB, mediaType: "image/png" }, [])).toBeNull();
  });

  it("names the limit a file breaks", () => {
    expect(attachmentProblem({ name: "big.png", size: 6 * MB, mediaType: "image/png" }, [])).toBe("big.png: en fazla 5.0 MB olabilir");
    expect(attachmentProblem({ name: "x.docx", size: 10, mediaType: null }, [])).toMatch(/bu tür eklenemez/);
    expect(attachmentProblem({ name: "e.txt", size: 0, mediaType: "text/plain" }, [])).toBe("e.txt: dosya boş");
  });

  it("limits the count and the total of one message", () => {
    expect(attachmentProblem({ name: "11.png", size: 1, mediaType: "image/png" }, Array.from({ length: 10 }, () => ({ size: 1 })))).toMatch(/en fazla 10 dosya/);
    expect(attachmentProblem({ name: "c.pdf", size: 15 * MB, mediaType: "application/pdf" }, [{ size: 10 * MB }])).toMatch(/toplam 20.0 MB/);
  });
});

describe("pastedName", () => {
  it("names a pasted screenshot by when it was taken and keeps a real file name", () => {
    const at = new Date(2026, 11, 8, 9, 5, 7);
    expect(pastedName("image.png", "image/png", at)).toBe("Ekran görüntüsü 2026-12-08 09.05.07.png");
    expect(pastedName("", "image/jpeg", at)).toBe("Ekran görüntüsü 2026-12-08 09.05.07.jpeg");
    expect(pastedName("login-error.png", "image/png", at)).toBe("login-error.png");
  });
});

describe("pastedPaths", () => {
  it("takes image and PDF paths a clipboard manager pastes, spaces and file URLs included", () => {
    expect(pastedPaths("/Users/qa/Library/Application Support/com.raycast.macos/clipboard/dyn-c23c.png")).toEqual(["/Users/qa/Library/Application Support/com.raycast.macos/clipboard/dyn-c23c.png"]);
    expect(pastedPaths("~/Desktop/a.PNG\n~/Desktop/spec.pdf\n")).toEqual(["~/Desktop/a.PNG", "~/Desktop/spec.pdf"]);
    expect(pastedPaths("file:///Users/qa/shot%201.jpg")).toEqual(["file:///Users/qa/shot%201.jpg"]);
    expect(pastedPaths("C:\\Users\\qa\\Pictures\\shot.webp")).toEqual(["C:\\Users\\qa\\Pictures\\shot.webp"]);
  });

  it("leaves any other text as text", () => {
    expect(pastedPaths("lsdjglksadjg /Users/qa/shot.png")).toBeNull();
    expect(pastedPaths("/var/log/system.log")).toBeNull();
    expect(pastedPaths("shot.png")).toBeNull();
    expect(pastedPaths("")).toBeNull();
  });
});

describe("formatBytes", () => {
  it("rounds to a readable unit", () => {
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1.5 * MB)).toBe("1.5 MB");
  });
});
