/**
 * Two-step destructive buttons (arm, then confirm) are only safe if the confirm is a separate decision. A
 * double-click on the arming spot otherwise arms and confirms in one gesture and deletes for good.
 */

/** About the OS double-click interval: a confirm sooner than this was not a reaction to the armed button. */
export const CONFIRM_GUARD_MS = 500;

/** Whether a click on an armed button is a deliberate confirmation. `clickCount` is MouseEvent.detail. */
export function isDeliberateConfirm({ armedAt, now, clickCount }: { armedAt: number; now: number; clickCount: number }): boolean {
  if (clickCount > 1) return false;
  return now - armedAt >= CONFIRM_GUARD_MS;
}
