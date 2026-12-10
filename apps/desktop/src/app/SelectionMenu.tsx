/**
 * Text picked in the conversation gets a small menu over it: quote it into the message being written, or copy
 * it. Only the conversation's text can be selected (`.selectable`); the rest of the app stays native.
 */
import { Check, Copy, Quote } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { menuAnchor } from "../lib/selection";

/** Marks the element whose selections get the menu (the session's conversation and its subagent pane). */
export const SELECTION_SCOPE_ATTRIBUTE = "data-selection-scope";
/** Half the menu's width, for keeping it inside the window. */
const MENU_HALF_WIDTH = 100;
const COPIED_FLASH_MS = 900;
const SPRING = { type: "spring", stiffness: 600, damping: 34 } as const;

interface Picked {
  text: string;
  x: number;
  y: number;
  placement: "above" | "below";
}

function elementOf(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

/** A dialog over the window (a file preview, the update dialog) owns the keyboard and the pointer. */
function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/**
 * The current selection when it starts in the conversation's selectable text and holds text; null otherwise.
 * Text selected in a field (the message being written) is the field's own business.
 */
function readSelection(): Picked | null {
  if (dialogOpen()) return null;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer);
  if (!start?.closest(".selectable") || !start.closest(`[${SELECTION_SCOPE_ATTRIBUTE}]`)) return null;
  const text = selection.toString().trim();
  if (text === "") return null;
  const box = range.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  return { text, ...menuAnchor(box, window.innerWidth, MENU_HALF_WIDTH) };
}

/** `onQuote` is null where this device may only read the session: then the menu only copies. */
export function SelectionMenu({ onQuote }: { onQuote: ((text: string) => void) | null }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  /** The text just copied, while its confirmation shows. */
  const [copied, setCopied] = useState<string | null>(null);
  const shown = useRef(false);
  shown.current = picked !== null;

  const refresh = useCallback(() => setPicked(readSelection()), []);

  useEffect(() => {
    // Shown once the pointer is released (not while dragging), and for keyboard selections (shift + arrows).
    const onPointerUp = () => requestAnimationFrame(refresh);
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key === "Shift") refresh();
    };
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) setPicked(null);
    };
    // Follows the text while the conversation scrolls; hides when the window changes size.
    const onScroll = () => {
      if (shown.current) refresh();
    };
    const onResize = () => setPicked(null);
    // Capture phase, before the app-level Esc that would close the whole session.
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog opened over the selection takes the Esc; the selection waits underneath.
      if (event.key !== "Escape" || !shown.current || event.defaultPrevented || dialogOpen()) return;
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      setPicked(null);
    };
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [refresh]);

  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => {
      setCopied(null);
      // A selection made meanwhile keeps its menu.
      setPicked((current) => (current?.text === copied ? null : current));
    }, COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => setCopied(text),
      () => setPicked(null),
    );
  };
  const quote = (text: string) => {
    onQuote?.(text);
    window.getSelection()?.removeAllRanges();
    setPicked(null);
  };

  return createPortal(
    <AnimatePresence>
      {picked && (
        <motion.div
          key="selection-menu"
          role="toolbar"
          aria-label="Seçili metin"
          initial={{ opacity: 0, scale: 0.92, y: picked.placement === "above" ? 4 : -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.12 } }}
          transition={SPRING}
          // Pressing a button must not clear the selection it acts on.
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          style={{ left: picked.x, top: picked.y, translateX: "-50%", translateY: picked.placement === "above" ? "-100%" : "0%" }}
          className="fixed z-[70] flex items-center gap-0.5 rounded-xl border border-white/[0.1] bg-gradient-to-b from-harbor-800 to-harbor-900 p-1 shadow-[0_14px_36px_-14px_rgba(0,0,0,0.9),0_0_0_1px_rgba(0,0,0,0.25)]"
        >
          {onQuote && (
            <MenuButton icon={<Quote className="size-3.5" />} onClick={() => quote(picked.text)} title="Mesaja alıntı olarak ekle">
              Alıntıla
            </MenuButton>
          )}
          <MenuButton
            icon={
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={copied === picked.text ? "done" : "copy"}
                  initial={{ scale: 0.5, rotate: -30, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.5, rotate: 30, opacity: 0 }}
                  transition={SPRING}
                  className="grid"
                >
                  {copied === picked.text ? <Check className="size-3.5 text-jade" /> : <Copy className="size-3.5" />}
                </motion.span>
              </AnimatePresence>
            }
            onClick={() => copy(picked.text)}
            title="Panoya kopyala (⌘C / Ctrl+C da çalışır)"
          >
            {copied === picked.text ? "Kopyalandı" : "Kopyala"}
          </MenuButton>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function MenuButton({ icon, children, onClick, title }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; title: string }) {
  return (
    <motion.button
      type="button"
      title={title}
      onClick={onClick}
      whileTap={{ scale: 0.94 }}
      className="flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-ink-200 transition-colors hover:bg-white/[0.07] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      {icon}
      {children}
    </motion.button>
  );
}
