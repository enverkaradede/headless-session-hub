/**
 * How long sessions are kept, and when quiet ones move under "Arşiv". Shortening the retention deletes at
 * once, so the count is fetched first and confirmed in place.
 */
import type { EngineSettings } from "@hub/protocol";
import { Archive, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { isDeliberateConfirm } from "../../lib/confirm";
import { rpc } from "../../lib/ipc";
import { Button, Card, Row, Segmented, TextField } from "../../ui/kit";
import { useToasts } from "../../ui/toasts";

type RetentionMode = "forever" | "days";
const RETENTION_OPTIONS: ReadonlyArray<{ value: RetentionMode; label: string }> = [
  { value: "forever", label: "Sonsuza kadar" },
  { value: "days", label: "Gün sınırı" },
];
/** Offered when the owner switches from "forever" to a limit. */
const SUGGESTED_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 3650;
const MAX_ARCHIVE_AFTER_DAYS = 365;

interface PendingRetention {
  days: number;
  count: number;
  armedAt: number;
}

function toInt(value: string, min: number, max: number): number | null {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function RetentionCard({ device, settings, update }: {
  device: string;
  settings: EngineSettings;
  update: (patch: Partial<EngineSettings>, success?: string) => Promise<unknown>;
}) {
  const { push } = useToasts();
  const [pending, setPending] = useState<PendingRetention | null>(null);
  const [checking, setChecking] = useState(false);
  // An engine before 0.5 sends neither field: it has no session retention to configure.
  if (settings.sessionRetentionDays === undefined || settings.archiveAfterDays === undefined) return null;
  const retention = settings.sessionRetentionDays;

  const propose = async (days: number) => {
    if (days === retention) {
      setPending(null);
      return;
    }
    setChecking(true);
    try {
      const { count } = await rpc(device, "sessions.expiredCount", { days });
      if (count === 0) {
        setPending(null);
        await update({ sessionRetentionDays: days }, "Saklama süresi kaydedildi");
      } else {
        setPending({ days, count, armedAt: performance.now() });
      }
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Silinecek oturumlar sayılamadı");
    } finally {
      setChecking(false);
    }
  };

  const mode: RetentionMode = pending || retention !== null ? "days" : "forever";
  const shownDays = pending?.days ?? retention ?? SUGGESTED_RETENTION_DAYS;

  return (
    <Card title="Saklama ve arşiv" icon={Archive}>
      <Row
        label="Oturumları sakla"
        hint={
          mode === "forever"
            ? "Hiçbir oturum kendiliğinden silinmez."
            : "Son etkinliği bu süreden eski oturumlar geçmişiyle birlikte silinir. Çalışan ve senden cevap bekleyen oturumlar hiç silinmez."
        }
      >
        <div className="flex items-center gap-2">
          {mode === "days" && (
            <TextField
              label="Gün"
              value={String(shownDays)}
              onCommit={(value) => {
                const next = toInt(value, 1, MAX_RETENTION_DAYS);
                if (next !== null) void propose(next);
              }}
              className="w-16 text-center"
            />
          )}
          <Segmented
            value={mode}
            options={RETENTION_OPTIONS}
            onChange={(next) => {
              if (next === "forever") {
                setPending(null);
                if (retention !== null) void update({ sessionRetentionDays: null }, "Oturumlar artık silinmeyecek");
              } else {
                void propose(SUGGESTED_RETENTION_DAYS);
              }
            }}
            size="sm"
          />
        </div>
      </Row>
      <AnimatePresence initial={false}>
        {pending && (
          <motion.div
            key="confirm"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 40 }}
            className="overflow-hidden"
          >
            <div role="alert" className="mt-1 mb-3 flex items-center gap-3 rounded-xl border border-rose-glow/25 bg-rose-glow/[0.06] px-3.5 py-3">
              <Trash2 className="size-4 shrink-0 text-rose-glow" />
              <p className="flex-1 text-[12.5px] leading-relaxed text-ink-200">
                Kaydedersen son etkinliği {pending.days} günden eski <span className="font-semibold text-ink-50">{pending.count} oturum</span> geçmişiyle birlikte hemen silinir. Bu geri alınamaz.
              </p>
              <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                Vazgeç
              </Button>
              <Button
                size="sm"
                variant="danger"
                loading={checking}
                onClick={(event) => {
                  if (!isDeliberateConfirm({ armedAt: pending.armedAt, now: performance.now(), clickCount: event.detail })) return;
                  const days = pending.days;
                  setPending(null);
                  void update({ sessionRetentionDays: days }, "Saklama süresi kaydedildi");
                }}
              >
                Sil ve kaydet
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <Row label="Arşive taşı (gün)" hint="Son etkinliği bu süreden eski, çalışmayan ve cevap beklemeyen oturumlar listenin altındaki Arşiv'e geçer. Hiçbir şey silinmez.">
        <TextField
          label="Gün"
          value={String(settings.archiveAfterDays)}
          onCommit={(value) => {
            const next = toInt(value, 1, MAX_ARCHIVE_AFTER_DAYS);
            if (next !== null) void update({ archiveAfterDays: next }, "Kaydedildi");
          }}
          className="w-16 text-center"
        />
      </Row>
    </Card>
  );
}
