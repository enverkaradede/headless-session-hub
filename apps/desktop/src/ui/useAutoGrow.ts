/** A message field that grows with what is written in it, as chat apps do, and scrolls only past a height. */
import { useLayoutEffect, type RefObject } from "react";

/**
 * The height a field takes for content `contentHeight` px tall (its scrollHeight) plus its borders, and whether
 * it then has to scroll. Below `maxHeight` it shows everything; from there on it stays that tall and scrolls.
 */
export function autoGrowHeight(contentHeight: number, borders: number, maxHeight: number): { height: number; scrolls: boolean } {
  const needed = contentHeight + borders;
  return needed > maxHeight ? { height: maxHeight, scrolls: true } : { height: needed, scrolls: false };
}

/**
 * Fits the textarea to its text, and to its placeholder while empty (a long hint wraps on a narrow window and
 * would otherwise show a scrollbar). Refits when the text or the placeholder changes and when the field's width
 * changes.
 */
export function useAutoGrow(field: RefObject<HTMLTextAreaElement | null>, value: string, placeholder: string, maxHeight: number): void {
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    const fit = () => {
      element.style.height = "auto";
      const borders = element.offsetHeight - element.clientHeight;
      const { height, scrolls } = autoGrowHeight(element.scrollHeight, borders, maxHeight);
      element.style.height = `${height}px`;
      element.style.overflowY = scrolls ? "auto" : "hidden";
    };
    fit();
    // The parent, not the field: the field's own height changes on every fit.
    const container = element.parentElement;
    if (!container) return;
    let width = container.clientWidth;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth === width) return;
      width = container.clientWidth;
      fit();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [field, value, placeholder, maxHeight]);
}
