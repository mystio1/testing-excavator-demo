"use client";

import { useRef, useState } from "react";
import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AttachmentPicker } from "@/components/attachment-picker";
import { HoursWorkedPreview } from "@/components/hours-worked-preview";
import { todayLocal } from "@/lib/utils/dates";
import { ot, otMsg, type OperatorLang } from "@/lib/i18n/operator";
import { useOperatorForm } from "./offline-provider";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function EndWorkDialog({
  requestId,
  currentHourMeter,
  startHourMeter,
  startDate,
  endDate,
  attachment,
  dieselLiters,
  dieselDate,
  notes,
  resubmitting = false,
  lang,
}: {
  requestId: string;
  currentHourMeter: number;
  /** The reading the job started at — total hours are counted from it. */
  startHourMeter: number;
  /** The work date the operator entered when starting. */
  startDate: Date;
  /** A previously submitted work end date (resubmission after a reject). */
  endDate?: Date | null;
  /** The tool already recorded for this job, if any. */
  attachment?: string | null;
  /** Diesel and note entered when starting (or before the job was sent back). */
  dieselLiters?: number | null;
  dieselDate?: Date | null;
  notes?: string | null;
  /** The admin sent the job back: anything, the tool included, may be what needs correcting. */
  resubmitting?: boolean;
  lang: OperatorLang;
}) {
  const [open, setOpen] = useState(false);
  const [toolError, setToolError] = useState<string | null>(null);
  const [endReading, setEndReading] = useState(String(currentHourMeter));
  const endInput = useRef<HTMLInputElement>(null);
  const today = todayLocal();
  const startDateValue = new Date(startDate).toISOString().slice(0, 10);
  const endDateValue = endDate ? new Date(endDate).toISOString().slice(0, 10) : startDateValue;
  const { error, pending, run } = useOperatorForm("end");
  const t = (key: string) => ot(lang, key);
  const toolLabels: Record<string, string> = { Bucket: t("tool.bucket"), Breaker: t("tool.breaker"), Chaining: t("tool.chaining") };
  const toolLocked = !!attachment && !resubmitting;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // A job always needs a tool; one chosen at start is pre-selected here.
    const tool = toolLocked ? attachment : fd.get("attachment");
    if (!tool) {
      setToolError(t("tool.required"));
      return;
    }
    // Checked here too: without a network the server can't say so until much later.
    if (!(Number(endReading) > startHourMeter)) {
      endInput.current?.focus();
      return;
    }
    const ok = await run({
      requestId,
      endHourMeter: fd.get("endHourMeter"),
      endDate: fd.get("endDate") || undefined,
      attachment: tool,
      dieselLiters: fd.get("dieselLiters") || null,
      dieselDate: fd.get("dieselDate") || undefined,
      notes: fd.get("notes") ?? "",
    });
    if (ok) setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setEndReading(String(currentHourMeter));
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            size="lg"
            variant="outline"
            className="h-12 w-full border-destructive text-destructive text-base hover:bg-destructive/10"
          />
        }
      >
        <Square className="size-5" />
        {resubmitting ? t("edit.resubmit") : t("endWork.trigger")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("endWork.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`endHourMeter-${requestId}`} className="text-base">
              {t("endWork.endingHourMeter")}
            </Label>
            <Input
              key={currentHourMeter}
              ref={endInput}
              id={`endHourMeter-${requestId}`}
              name="endHourMeter"
              type="number"
              step="0.01"
              min="0"
              value={endReading}
              onChange={(e) => setEndReading(e.target.value)}
              required
              className="h-12 text-base"
              autoFocus
            />
            <HoursWorkedPreview
              startHourMeter={startHourMeter}
              endHourMeter={endReading}
              label={t("endWork.totalHours")}
              invalidText={t("endWork.endBelowStart")}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`endDate-${requestId}`} className="text-base">
              {t("endWork.workEndDate")}
            </Label>
            <Input
              key={endDateValue}
              id={`endDate-${requestId}`}
              name="endDate"
              type="date"
              defaultValue={endDateValue}
              min={startDateValue}
              max={today}
              className="h-12 text-base"
            />
            <p className="text-xs text-muted-foreground">{t("endWork.workEndDateHelp")}</p>
          </div>

          {toolLocked ? (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-3">
              <span className="text-muted-foreground">{t("startWork.attachment")}</span>
              <span className="font-semibold">{toolLabels[attachment] ?? attachment}</span>
            </div>
          ) : (
            <AttachmentPicker
              key={attachment ?? "none"}
              name="attachment"
              defaultValue={attachment}
              label={t("startWork.attachment")}
              required
              error={toolError}
              onValueChange={() => setToolError(null)}
              optionLabels={toolLabels}
            />
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`end-dieselLiters-${requestId}`} className="text-base">
                {t("startWork.dieselReceived")}
              </Label>
              <Input
                id={`end-dieselLiters-${requestId}`}
                name="dieselLiters"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                defaultValue={dieselLiters ?? undefined}
                className="h-12 text-base"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`end-dieselDate-${requestId}`} className="text-base">
                {t("startWork.dieselDate")}
              </Label>
              <Input
                id={`end-dieselDate-${requestId}`}
                name="dieselDate"
                type="date"
                max={today}
                defaultValue={dieselDate ? new Date(dieselDate).toISOString().slice(0, 10) : startDateValue}
                className="h-12 text-base"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`end-notes-${requestId}`} className="text-base">
              {t("startWork.note")}
            </Label>
            <Textarea
              id={`end-notes-${requestId}`}
              name="notes"
              defaultValue={notes ?? ""}
              placeholder={t("startWork.notePlaceholder")}
              className="min-h-20"
            />
          </div>

          <p className="text-xs text-muted-foreground">{t("endWork.help")}</p>

          {error && <p role="alert" className="text-sm font-medium text-destructive">{otMsg(lang, error)}</p>}

          <DialogFooter className="-mx-0 -mb-0 rounded-none border-0 bg-transparent p-0 sm:justify-stretch">
            <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
              {pending ? t("endWork.submitting") : t("endWork.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
