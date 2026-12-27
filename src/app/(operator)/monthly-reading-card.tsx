"use client";

import { useSWRConfig } from "swr";
import { CalendarCheck } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { ot, otMsg, type OperatorLang } from "@/lib/i18n/operator";
import type { DueReading } from "@/lib/services/monthly";
import { formatDate } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Asks the operator for the hour meter once a month of a monthly hire is over. */
export function MonthlyReadingCard({ due, lang }: { due: DueReading; lang: OperatorLang }) {
  const { mutate } = useSWRConfig();
  const t = (key: string, vars?: Record<string, string | number>) => ot(lang, key, vars);
  const { run, pending, error } = useApiForm(async (endMeter: number) => {
    try {
      await apiFetch("/api/operator/monthly-reading", {
        method: "POST",
        body: JSON.stringify({ hireId: due.hireId, periodStart: due.periodStart, endMeter }),
      });
    } finally {
      // Also after a refusal: the owner may have entered it first, and then the card goes away.
      await mutate("/api/operator/home");
    }
  });

  return (
    <Card className="border-primary/40">
      <CardContent>
        <form
          key={due.periodStart}
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(Number(new FormData(e.currentTarget).get("endMeter")));
          }}
        >
          <h2 className="flex items-center gap-2 font-bold">
            <CalendarCheck className="size-5 text-primary-text" />
            {t("monthly.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("monthly.ask", { from: formatDate(new Date(due.periodStart)), to: formatDate(new Date(due.periodEnd)) })}
          </p>
          <p className="flex justify-between text-sm">
            <span className="text-muted-foreground">{t("monthly.previous")}</span>
            <span className="font-semibold">{formatHours(due.previousMeter)}</span>
          </p>
          <Label htmlFor="monthly-end-meter" className="text-base">{t("monthly.reading")}</Label>
          <Input
            id="monthly-end-meter"
            name="endMeter"
            type="number"
            inputMode="decimal"
            min={due.previousMeter}
            step="0.01"
            required
            className="h-12 text-base"
          />
          {error && <p role="alert" className="text-sm font-medium text-destructive">{otMsg(lang, error)}</p>}
          <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
            {pending ? t("monthly.saving") : t("monthly.save")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
