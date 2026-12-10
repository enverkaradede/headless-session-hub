import { describe, expect, it } from "vitest";
import { MENU_GAP, menuAnchor, quoteInto } from "./selection";

describe("quoteInto", () => {
  it("starts an empty message with the quote and leaves a line for the reply", () => {
    expect(quoteInto("", "BE #31380 henüz next'e deploy edilmemiş")).toBe("> BE #31380 henüz next'e deploy edilmemiş\n\n");
  });

  it("quotes every line, keeping blank lines inside the quote", () => {
    expect(quoteInto("", "Pass: C4, C5\n\nFail: C1\r\nBlocked: C2  ")).toBe("> Pass: C4, C5\n>\n> Fail: C1\n> Blocked: C2\n\n");
  });

  it("puts the quote under what was already written", () => {
    expect(quoteInto("Şu kısım yanlış:\n\n", "  4 Pass / 2 Fail \n")).toBe("Şu kısım yanlış:\n\n> 4 Pass / 2 Fail\n\n");
  });
});

describe("menuAnchor", () => {
  const box = { top: 300, bottom: 320, left: 400, right: 600 };

  it("sits centred above the selection", () => {
    expect(menuAnchor(box, 1600, 80)).toEqual({ x: 500, y: 300 - MENU_GAP, placement: "above" });
  });

  it("opens below a selection at the top of the window", () => {
    expect(menuAnchor({ ...box, top: 20, bottom: 40 }, 1600, 80)).toEqual({ x: 500, y: 40 + MENU_GAP, placement: "below" });
  });

  it("opens below when the room above is under the header", () => {
    expect(menuAnchor({ ...box, top: 150, bottom: 170 }, 1600, 80, 140).placement).toBe("below");
  });

  it("stays inside the window near either edge", () => {
    expect(menuAnchor({ ...box, left: 0, right: 20 }, 1600, 80).x).toBe(80 + MENU_GAP);
    expect(menuAnchor({ ...box, left: 1580, right: 1600 }, 1600, 80).x).toBe(1600 - 80 - MENU_GAP);
  });
});
