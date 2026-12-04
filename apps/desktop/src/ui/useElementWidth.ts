/** Live content width of an element, for layouts that switch on the space a view actually has. */
import { useLayoutEffect, useState } from "react";

/**
 * Returns a callback ref and the element's width in whole pixels (0 until measured). A callback ref, so an
 * element that mounts later than the component (after a loading state) is still observed.
 */
export function useElementWidth<T extends HTMLElement>(): [(element: T | null) => void, number] {
  const [element, setElement] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element) return;
    setWidth(Math.round(element.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, width];
}
