"use client";

import Link from "next/link";
import useSWR from "swr";
import { AlertTriangle } from "lucide-react";
import type {
  getPreviousServiceSummary,
  getReplacementHistory,
  listComponentCatalog,
  listServiceHistory,
} from "@/lib/services/serviceRecords";
import { swrFetcher } from "@/lib/api-client";
import type { Plain } from "@/lib/plain";
import { NO_FILTER, searchParts } from "@/lib/service-search";
import { formatDate } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";
import { formatCurrency } from "@/lib/utils/currency";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BasicServiceDialog } from "./basic-service-dialog";
import { AddServiceDialog } from "./add-service-dialog";
import { EditServiceDialog } from "./edit-service-dialog";
import { PartSearch } from "./part-search";

type ServiceStatus = {
  interval: number;
  lastBasicReading: number | null;
  nextDueHour: number;
  dueInHours: number;
  overdue: boolean;
  dueSoon: boolean;
};

type ServiceTabData = {
  catalogGroups: Plain<Awaited<ReturnType<typeof listComponentCatalog>>>;
  previousSummary: Plain<Awaited<ReturnType<typeof getPreviousServiceSummary>>>;
  history: Plain<Awaited<ReturnType<typeof listServiceHistory>>>;
  replacements: Plain<Awaited<ReturnType<typeof getReplacementHistory>>>;
};

export function ServiceTab({
  excavatorId,
  currentHourMeter,
  serviceStatus,
}: {
  excavatorId: string;
  currentHourMeter: number;
  serviceStatus: ServiceStatus;
}) {
  const { data } = useSWR<ServiceTabData>(`/api/excavators/${excavatorId}/service-tab`, swrFetcher, {
    dedupingInterval: 15_000,
  });

  if (!data) {
    return <Card><CardContent className="py-8 text-center text-muted-foreground">Loading…</CardContent></Card>;
  }

  const { catalogGroups, previousSummary, history, replacements } = data;
  const flatCatalog = catalogGroups.flatMap((g) => g.components.map((c) => ({ id: c.id, name: c.name, category: c.category })));
  const edit = { excavatorId, currentHourMeter, catalog: flatCatalog };
  const lastServices = new Map(searchParts(history, flatCatalog, NO_FILTER).map((p) => [p.id, p.last]));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-y-2 text-sm sm:grid-cols-4">
            <div>
              <p className="text-muted-foreground">Current Meter</p>
              <p className="font-bold">{formatHours(currentHourMeter)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Last Basic Service</p>
              <p className="font-bold">{serviceStatus.lastBasicReading != null ? formatHours(serviceStatus.lastBasicReading) : "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Next Basic Service</p>
              <p className="font-bold">{formatHours(serviceStatus.nextDueHour)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Remaining</p>
              <p
                className={
                  serviceStatus.overdue
                    ? "font-bold text-destructive"
                    : serviceStatus.dueSoon
                      ? "font-bold text-idle-foreground"
                      : "font-bold"
                }
              >
                {serviceStatus.overdue
                  ? `Overdue by ${Math.abs(serviceStatus.dueInHours)} hrs`
                  : `${serviceStatus.dueInHours} hrs`}
              </p>
            </div>
          </div>

          <p className="text-sm text-muted-foreground">
            Basic service every {formatHours(serviceStatus.interval)}. Change the interval in Edit.
            {serviceStatus.lastBasicReading == null && " Using the starting meter until the first confirmed basic service."}
          </p>
          <BasicServiceDialog id={excavatorId} meter={currentHourMeter} interval={serviceStatus.interval} />
          <AddServiceDialog
            excavatorId={excavatorId}
            currentHourMeter={currentHourMeter}
            catalog={flatCatalog}
            previousItems={previousSummary.items}
            flagged={previousSummary.flagged}
          />
        </CardContent>
      </Card>

      {previousSummary.flagged.length > 0 && (
        <Card className="border-service/30 bg-service/5">
          <CardContent className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-service">
              <AlertTriangle className="size-4" />
              Needs Attention
            </p>
            {previousSummary.flagged.map((f) => (
              <p key={f.serviceItemId} className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{f.name}</span> was marked &ldquo;{f.action}&rdquo; in
                the last service.
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <PartSearch history={history} catalog={flatCatalog} currentHourMeter={currentHourMeter} />

      <Tabs defaultValue="service" className="gap-3">
        <TabsList className="h-11! w-full">
          <TabsTrigger value="service">Service ({history.length})</TabsTrigger>
          <TabsTrigger value="replacement">Replacement ({replacements.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="service" className="flex flex-col gap-2">
          {history.length === 0 && <Empty>No service records yet.</Empty>}
          {history.map((record) => (
            <Card key={record.id}>
              <CardContent className="flex flex-col gap-2 text-sm">
                <details>
                  <summary className="cursor-pointer">
                    <span className="inline-flex w-[calc(100%-1.25rem)] flex-wrap items-baseline justify-between gap-x-3 align-top font-semibold">
                      <span className="min-w-0">{serviceName(record.serviceType)}</span>
                      <span className="tabular-nums">{formatCurrency(record.cost)}</span>
                      <span className="w-full font-normal text-muted-foreground">
                        {formatDate(record.serviceDate)} · {formatHours(record.hourMeterAtService)}
                      </span>
                    </span>
                  </summary>
                  <div className="mt-2 flex flex-col gap-1.5 border-t pt-2">
                    {record.items.map((item) => (
                      <div key={item.id} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0">
                          {item.serviceItem.name}
                          {(item.brand || item.notes) && (
                            <span className="block text-muted-foreground">{[item.brand, item.notes].filter(Boolean).join(" · ")}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {item.action}
                          {item.cost > 0 ? ` · ${formatCurrency(item.cost)}` : ""}
                        </span>
                      </div>
                    ))}
                    {record.notes && <p className="mt-1 text-muted-foreground">{record.notes}</p>}
                  </div>
                </details>
                <div className="self-end">
                  <EditServiceDialog
                    {...edit}
                    label={`${serviceName(record.serviceType)} of ${formatDate(record.serviceDate)}`}
                    record={{ ...record, whole: record, parts: record.items.map((i) => ({ ...i, name: i.serviceItem.name })) }}
                  />
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
        <TabsContent value="replacement" className="flex flex-col gap-2">
          {replacements.length === 0 && (
            <Empty>No parts replaced yet. Parts you save as &ldquo;Replaced&rdquo; in a service show here.</Empty>
          )}
          {replacements.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{r.serviceItem.name}</p>
                  <p className="text-muted-foreground">
                    {formatDate(r.serviceRecord.serviceDate)} · {formatHours(r.serviceRecord.hourMeterAtService)}
                  </p>
                  {(r.brand || r.notes) && <p className="text-muted-foreground">{[r.brand, r.notes].filter(Boolean).join(" · ")}</p>}
                  {r.cost > 0 && <p className="font-semibold tabular-nums">{formatCurrency(r.cost)}</p>}
                </div>
                <EditServiceDialog
                  {...edit}
                  label={`${r.serviceItem.name} replaced on ${formatDate(r.serviceRecord.serviceDate)}`}
                  record={{ ...r.serviceRecord, parts: [{ ...r, name: r.serviceItem.name }] }}
                />
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>

      <div>
        <p className="mb-2 text-sm font-semibold text-muted-foreground">Component Status</p>
        <div className="flex flex-col gap-3">
          {catalogGroups.map((group) => (
            <Card key={group.category}>
              <CardContent className="flex flex-col gap-2">
                <p className="text-sm font-semibold text-muted-foreground">{group.category}</p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {group.components.map((c) => {
                    const last = lastServices.get(c.id);
                    return (
                      <Link
                        key={c.id}
                        href={`/excavators/detail/component?id=${excavatorId}&componentId=${c.id}`}
                        className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                      >
                        <span className="font-medium">{c.name}</span>
                        <span className="text-right text-muted-foreground">{last ? `${last.action} · ${formatDate(last.date)}` : "Never serviced"}</span>
                      </Link>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

const serviceName = (type: string | null) =>
  type === "BASIC_INTERVAL" ? "Basic Interval Service" : type === "GENERAL" ? "General Maintenance / Part Replacement" : type || "Earlier maintenance";

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="py-8 text-center text-muted-foreground">{children}</CardContent>
    </Card>
  );
}
