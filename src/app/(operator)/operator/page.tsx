"use client";

import { useEffect, useMemo } from "react";
import useSWR from "swr";
import { CloudOff } from "lucide-react";
import { withOutbox, type HomeData } from "@/lib/operator-home";
import { isOffline, parseSnapshot, readSnapshot, saveSnapshot } from "@/lib/operator-outbox";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatDateTime } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";
import { ot } from "@/lib/i18n/operator";
import { ExcavatorLogo } from "@/components/excavator-logo";
import { usePageTitle } from "@/components/page-title";
import { SubmitReadingDialog } from "../submit-reading-dialog";
import { StartWorkDialog } from "../start-work-dialog";
import { EndWorkDialog } from "../end-work-dialog";
import { EditWorkDialog } from "../edit-work-dialog";
import { DieselOnlyDialog } from "../diesel-only-dialog";
import { MonthlyReadingCard } from "../monthly-reading-card";
import { OperatorLanguageSwitcher } from "../operator-language-switcher";
import { useOperatorOffline } from "../offline-provider";
import { operatorFetcher } from "../operator-fetcher";
import { OutboxCard } from "../outbox-card";

export default function OperatorHomePage() {
  const { data: live, error } = useSWR<HomeData>("/api/operator/home", operatorFetcher);
  const { operatorId, items, settling } = useOperatorOffline();
  useEffect(() => {
    if (live) saveSnapshot(operatorId, { home: live });
  }, [live, operatorId]);
  const offline = !!error && isOffline(error);
  // What the server said last, plus the work still on this phone.
  const data = useMemo(() => {
    const saved = offline ? parseSnapshot<unknown, HomeData>(readSnapshot()) : null;
    const home = live ?? (saved?.operatorId === operatorId ? saved.home : undefined);
    return home && withOutbox(home, [...settling, ...items]);
  }, [live, offline, operatorId, settling, items]);
  usePageTitle(data?.excavator?.name);

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 p-10">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
          <ExcavatorLogo animated className="size-8" />
        </div>
      </div>
    );
  }

  const { operatorLang: lang, excavator, activeSession, openRequests, recentRequests, latestEndMeter, monthlyReading } = data;
  const t = (key: string, vars?: Record<string, string | number>) => ot(lang, key, vars);

  const waitingBadge = {
    label: (
      <>
        <CloudOff className="size-3" />
        {t(items[0]?.refused ? "offline.notSent" : "offline.waiting")}
      </>
    ),
    className: "bg-idle text-idle-foreground",
  };

  const LOG_STATUS_BADGE: Record<string, { label: string; className: string }> = {
    APPROVED: { label: t("status.approved"), className: "bg-working text-working-foreground" },
    PENDING: { label: t("status.pending"), className: "bg-idle text-idle-foreground" },
    REJECTED: { label: t("status.rejected"), className: "bg-destructive/10 text-destructive" },
  };

  const REQUEST_STATUS_BADGE: Record<string, { label: string; className: string }> = {
    ACTIVE: { label: t("status.inProgress"), className: "bg-primary text-primary-foreground" },
    PENDING: { label: t("status.pendingApproval"), className: "bg-idle text-idle-foreground" },
    APPROVED: { label: t("status.approved"), className: "bg-working text-working-foreground" },
    REJECTED: { label: t("status.rejected"), className: "bg-destructive/10 text-destructive" },
  };

  if (!excavator) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <OperatorLanguageSwitcher lang={lang} />
        <OutboxCard lang={lang} />
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            <h1>{t("home.notAssigned")}</h1>
          </CardContent>
        </Card>
      </div>
    );
  }

  // An admin-started job takes priority — the existing daily-reading flow
  // is unaffected by operator-initiated start/end.
  if (activeSession) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <OperatorLanguageSwitcher lang={lang} />
        <OutboxCard lang={lang} />
        <Card>
          <CardContent className="flex flex-col gap-2">
            <h1 className="text-lg font-bold">
              {excavator.name}
              {excavator.machineNumber ? ` (${excavator.machineNumber})` : ""}
            </h1>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t("home.currentHourMeter")}</span>
              <span className="font-semibold">{formatHours(excavator.currentHourMeter)}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("home.onJob", { customer: activeSession.customer.name, site: activeSession.site.name })}
            </p>
          </CardContent>
        </Card>

        {monthlyReading && <MonthlyReadingCard due={monthlyReading} lang={lang} />}
        <SubmitReadingDialog job={activeSession} lang={lang} />
        <DieselOnlyDialog excavatorId={excavator.id} lang={lang} />

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-muted-foreground">{t("home.recentReadings")}</p>
          {activeSession.dailyLogs.length === 0 && (
            <Card>
              <CardContent className="py-6 text-center text-muted-foreground">{t("home.noReadings")}</CardContent>
            </Card>
          )}
          {activeSession.dailyLogs.map((log) => {
            // A reading the owner entered was never the operator's to submit or
            // wait on, so it is marked by who added it rather than by a status
            // the operator cannot act on.
            const badge =
              log.waiting
                ? waitingBadge
                : log.source === "ADMIN"
                ? { label: "ADMIN", className: "bg-purple text-purple-foreground" }
                : (LOG_STATUS_BADGE[log.status] ?? LOG_STATUS_BADGE.APPROVED);
            return (
              <Card key={log.id}>
                <CardContent className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold">{formatDate(log.date)}</p>
                    <p className="text-sm text-muted-foreground">
                      {log.kind === "DIESEL_ONLY"
                        ? `${t("home.dieselOnly")} - ${t("home.dieselOnlyLine", { litres: log.dieselLiters ?? 0 })}`
                        : formatHours(log.hoursWorked)}
                    </p>
                    {log.createdAt && (
                      <p className="text-xs text-muted-foreground">
                        {log.source === "ADMIN" ? t("home.addedByAdmin") : t("home.submitted")}{" "}
                        {formatDateTime(log.createdAt)}
                      </p>
                    )}
                  </div>
                  <Badge className={badge.className}>{badge.label}</Badge>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    );
  }

  const openIds = new Set(openRequests.map((r) => r.id));
  const history = recentRequests.filter((r) => !openIds.has(r.id));

  return (
    <div className="flex flex-col gap-4 p-4">
      <OperatorLanguageSwitcher lang={lang} />
      <OutboxCard lang={lang} />
      <Card>
        <CardContent className="flex flex-col gap-2">
          <h1 className="text-lg font-bold">
            {excavator.name}
            {excavator.machineNumber ? ` (${excavator.machineNumber})` : ""}
          </h1>
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{t("home.currentHourMeter")}</span>
            <span className="font-semibold">{formatHours(excavator.currentHourMeter)}</span>
          </div>
        </CardContent>
      </Card>

      {monthlyReading && <MonthlyReadingCard due={monthlyReading} lang={lang} />}

      {/* Hide Start Work when an active job is already running (the End Work button is on the job card). */}
      {!openRequests.some((r) => r.status === "ACTIVE") && (
        <>
          <StartWorkDialog
            excavatorId={excavator.id}
            currentHourMeter={latestEndMeter}
            currentSiteName={excavator.currentSite?.name ?? null}
            lang={lang}
          />
          <DieselOnlyDialog excavatorId={excavator.id} lang={lang} />
        </>
      )}

      {openRequests.length === 0 && (
        <p className="text-center text-sm text-muted-foreground">{t("home.noJobRunning")}</p>
      )}

      {openRequests.map((req) => {
        const badge = req.waiting ? waitingBadge : (REQUEST_STATUS_BADGE[req.status] ?? REQUEST_STATUS_BADGE.ACTIVE);
        return (
          <Card key={req.id}>
            <CardContent className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold">
                  {req.status === "ACTIVE" && t("home.youStarted")}
                  {req.status === "PENDING" && t(req.waiting ? "offline.endSaved" : "home.waitingApproval")}
                  {req.status === "REJECTED" && t("home.sentBack")}
                </p>
                <Badge className={badge.className}>{badge.label}</Badge>
              </div>

              {req.status === "REJECTED" && req.rejectionNote && (
                <p className="text-sm text-muted-foreground">{t("home.adminNote", { note: req.rejectionNote })}</p>
              )}

              <div className="grid grid-cols-2 gap-y-1 text-sm">
                <span className="text-muted-foreground">{t("home.workDate")}</span>
                <span className="text-right font-semibold">{formatDate(req.startDate)}</span>
                <span className="text-muted-foreground">{t("home.startingReading")}</span>
                <span className="text-right font-semibold">{formatHours(req.startHourMeter)}</span>
                {req.endHourMeter != null && (
                  <>
                    <span className="text-muted-foreground">{t("home.ended")}</span>
                    <span className="text-right font-semibold">{req.endDate ? formatDate(req.endDate) : "—"}</span>
                    <span className="text-muted-foreground">{t("home.endingReading")}</span>
                    <span className="text-right font-semibold">{formatHours(req.endHourMeter)}</span>
                  </>
                )}
                {req.siteName && (
                  <>
                    <span className="text-muted-foreground">{t("home.site")}</span>
                    <span className="text-right font-semibold">{req.siteName}</span>
                  </>
                )}
                {req.attachment && (
                  <>
                    <span className="text-muted-foreground">{t("home.attachment")}</span>
                    <span className="text-right font-semibold">{req.attachment}</span>
                  </>
                )}
                {req.dieselLiters != null && (
                  <>
                    <span className="text-muted-foreground">{t("home.diesel")}</span>
                    <span className="text-right font-semibold">
                      {req.dieselLiters} L{req.dieselDate ? ` (${formatDate(req.dieselDate)})` : ""}
                    </span>
                  </>
                )}
                {req.notes && (
                  <>
                    <span className="text-muted-foreground">{t("home.note")}</span>
                    <span className="text-right font-semibold">{req.notes}</span>
                  </>
                )}
                {(req.submittedAt ?? req.createdAt) && (
                  <>
                    <span className="text-muted-foreground">{t(req.waiting ? "offline.savedAt" : "home.submitted")}</span>
                    <span className="text-right font-semibold">
                      {formatDateTime((req.submittedAt ?? req.createdAt) as Date)}
                    </span>
                  </>
                )}
              </div>

              <div className="flex gap-2 pt-1">
                {(req.status === "ACTIVE" || req.status === "PENDING") && !req.waiting && (
                  <EditWorkDialog
                    requestId={req.id}
                    status={req.status}
                    startDate={req.startDate}
                    endDate={req.endDate}
                    startHourMeter={req.startHourMeter}
                    endHourMeter={req.endHourMeter}
                    attachment={req.attachment}
                    siteName={req.siteName}
                    dieselLiters={req.dieselLiters}
                    dieselDate={req.dieselDate}
                    notes={req.notes}
                    lang={lang}
                  />
                )}
                {req.status === "ACTIVE" && (
                  <div className="flex-1">
                    <EndWorkDialog
                      requestId={req.id}
                      startHourMeter={req.startHourMeter}
                      currentHourMeter={excavator.currentHourMeter}
                      startDate={req.startDate}
                      attachment={req.attachment}
                      dieselLiters={req.dieselLiters}
                      dieselDate={req.dieselDate}
                      notes={req.notes}
                      lang={lang}
                    />
                  </div>
                )}
                {req.status === "REJECTED" && (
                  <div className="flex-1">
                    <EndWorkDialog
                      requestId={req.id}
                      startHourMeter={req.startHourMeter}
                      currentHourMeter={req.endHourMeter ?? excavator.currentHourMeter}
                      startDate={req.startDate}
                      endDate={req.endDate}
                      attachment={req.attachment}
                      dieselLiters={req.dieselLiters}
                      dieselDate={req.dieselDate}
                      notes={req.notes}
                      resubmitting
                      lang={lang}
                    />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}

      {history.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-muted-foreground">{t("home.recentJobRequests")}</p>
          {history.map((req) => {
            // The operator never submitted an admin's job, so a status badge
            // about their own request would be meaningless on it.
            const badge =
              req.source === "ADMIN"
                ? { label: "ADMIN", className: "bg-purple text-purple-foreground" }
                : (REQUEST_STATUS_BADGE[req.status] ?? REQUEST_STATUS_BADGE.APPROVED);
            return (
              <Card key={req.id}>
                <CardContent className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold">{formatDate(req.startDate)}</p>
                    <p className="text-sm text-muted-foreground">
                      {formatHours(req.startHourMeter)}
                      {req.endHourMeter != null ? ` → ${formatHours(req.endHourMeter)}` : ""}
                    </p>
                  </div>
                  <Badge className={badge.className}>{badge.label}</Badge>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
