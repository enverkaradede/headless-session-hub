/** Where a device's app keeps hubctl, for commands the owner (or their Claude) copies. */
import { useEffect, useState } from "react";
import { rpc } from "../lib/ipc";

/** null until known, and when the engine cannot tell; commands then fall back to a bare `hubctl`. */
export function useHubctlPath(device: string): string | null {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    rpc(device, "hooks.status", {})
      .then((status) => !cancelled && setPath(status.hubctlPath))
      // Only the copied commands lose their full path; they still work where hubctl is on PATH.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [device]);
  return path;
}
