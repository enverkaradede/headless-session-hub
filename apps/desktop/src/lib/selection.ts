/** Text picked in the conversation: quoting it into a message and placing the menu that offers it. */

/**
 * The message text with `picked` added as a Markdown quote, followed by an empty line for the reply. An
 * existing draft keeps its text and the quote goes below it.
 */
export function quoteInto(draft: string, picked: string): string {
  const lines = picked.replace(/\r\n?/g, "\n").trim().split("\n");
  const quote = lines.map((line) => (line.trimEnd() === "" ? ">" : `> ${line.trimEnd()}`)).join("\n");
  const kept = draft.trimEnd();
  return kept === "" ? `${quote}\n\n` : `${kept}\n\n${quote}\n\n`;
}

/** Where a selection sits on screen, as Range.getBoundingClientRect() reports it. */
export interface SelectionBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Room kept between the menu and the selection, and between the menu and the window's edges. */
export const MENU_GAP = 8;
/** Height the menu needs above the selection; with less room it opens below. */
export const MENU_HEIGHT = 36;

/**
 * The menu's anchor: horizontally centred on the selection, kept `halfWidth` plus a gap inside the window;
 * above the selection when there is room, otherwise below it.
 */
export function menuAnchor(box: SelectionBox, viewportWidth: number, halfWidth: number, topLimit = 0): { x: number; y: number; placement: "above" | "below" } {
  const centre = (box.left + box.right) / 2;
  const x = Math.min(Math.max(centre, halfWidth + MENU_GAP), Math.max(halfWidth + MENU_GAP, viewportWidth - halfWidth - MENU_GAP));
  const above = box.top - MENU_GAP - MENU_HEIGHT >= topLimit;
  return above ? { x, y: box.top - MENU_GAP, placement: "above" } : { x, y: box.bottom + MENU_GAP, placement: "below" };
}
