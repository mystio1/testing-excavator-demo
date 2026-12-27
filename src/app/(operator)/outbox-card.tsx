"use client";

import { CheckCircle2, CloudOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ot, otMsg, type OperatorLang } from "@/lib/i18n/operator";
import type { OutboxItem } from "@/lib/operator-outbox";
import { formatDate } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";
import { useOperatorOffline } from "./offline-provider";

const LABELS = { start: "startWork.trigger", end: "endWork.trigger", reading: "offline.reading", diesel: "home.dieselOnly" };

function describe({ kind, body, hours }: OutboxItem): string {
  const date = body.startDate ?? body.endDate ?? body.date;
  const detail = {
    start: () => formatHours(Number(body.startHourMeter)),
    end: () => formatHours(Number(body.endHourMeter)),
    reading: () => formatHours(hours ?? 0),
    diesel: () => `${body.dieselLiters} L`,
  }[kind]();
  return `${typeof date === "string" ? `${formatDate(new Date(date))} · ` : ""}${detail}`;
}

/** Tells the operator where their work is: saved on the phone, sent, or refused. */
export function OutboxCard({ lang }: { lang: OperatorLang }) {
  const { offline, items, sending, sent, dismissSent, sync, retry, remove } = useOperatorOffline();
  const t = (key: string) => ot(lang, key);

  if (items.length === 0) {
    if (sent) {
      return (
        <Card role="status" className="border-working/60">
          <CardContent className="flex items-center gap-3">
            <CheckCircle2 className="size-6 shrink-0 text-working" />
            <p className="flex-1 font-semibold">{t(sent === "approval" ? "offline.sentApproval" : "offline.sent")}</p>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={t("offline.close")} onClick={dismissSent}>
              <X className="size-4" />
            </Button>
          </CardContent>
        </Card>
      );
    }
    return offline ? (
      <p role="status" className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium">
        <CloudOff className="size-4 shrink-0" />
        {t("offline.lastSaved")}
      </p>
    ) : null;
  }

  const refused = items[0].refused;
  return (
    <Card className={refused ? "border-destructive/60" : "border-primary/60"}>
      <CardContent className="flex flex-col gap-3">
        <div role="status" className="flex items-start gap-3">
          <CloudOff className="mt-0.5 size-5 shrink-0" />
          <div>
            <h2 className="font-bold">{t(refused ? "offline.refused" : "offline.saved")}</h2>
            <p className={refused ? "text-sm font-medium text-destructive" : "text-sm text-muted-foreground"}>
              {refused ? otMsg(lang, refused) : t(sending ? "offline.sending" : "offline.waitingHelp")}
            </p>
          </div>
        </div>
        <ul className="flex flex-col divide-y">
          {items.map((item) => (
            <li key={item.key} className="flex items-center justify-between gap-3 py-2">
              <div>
                <p className="font-semibold">{t(LABELS[item.kind])}</p>
                <p className="text-sm text-muted-foreground">{describe(item)}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (window.confirm(t("offline.removeConfirm"))) remove(item.key);
                }}
              >
                {t("offline.remove")}
              </Button>
            </li>
          ))}
        </ul>
        <Button type="button" variant="secondary" className="h-11" disabled={sending} onClick={refused ? retry : () => void sync()}>
          {t(sending ? "offline.sending" : refused ? "offline.retry" : "offline.sendNow")}
        </Button>
      </CardContent>
    </Card>
  );
}
