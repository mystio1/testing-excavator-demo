"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Switch } from "@base-ui/react/switch";
import { Pencil, Plus } from "lucide-react";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import type { TaxKind } from "@/lib/tax";
import { cn } from "@/lib/utils";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Loading from "../../loading";
import { TaxDialog } from "./tax-dialog";

export type Tax = {
  id: string;
  version: number;
  name: string;
  kind: TaxKind;
  rate: number;
  cgstTaxId: string | null;
  sgstTaxId: string | null;
  isActive: boolean;
};

type Tab = "rates" | "groups";
const KIND_ORDER: TaxKind[] = ["EXEMPT", "CGST", "SGST", "IGST", "GROUP"];

export default function TaxListPage() {
  const { data, error } = useSWR<{ taxes: Tax[] }>("/api/settings/taxes", swrFetcher);
  const { mutate } = useSWRConfig();
  const [tab, setTab] = useState<Tab>("rates");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ tax: Tax | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);

  if (error && !data) return <FormAlert className="p-6">Could not load the tax list.</FormAlert>;
  if (!data) return <Loading />;

  /** The bill forms keep their own copy of the active taxes, so refresh those too. */
  const refresh = () =>
    mutate((k) => typeof k === "string" && (k.startsWith("/api/settings/taxes") || k.startsWith("/api/bills/new")));

  async function toggle(tax: Tax) {
    setBusyId(tax.id);
    setToggleError(null);
    try {
      await apiFetch(`/api/settings/taxes/${tax.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !tax.isActive, expectedVersion: tax.version }),
      });
    } catch (err) {
      setToggleError(err instanceof Error ? err.message : "Could not change this tax");
    } finally {
      await refresh();
      setBusyId(null);
    }
  }

  const byId = new Map(data.taxes.map((t) => [t.id, t]));
  const query = search.trim().toLowerCase();
  const listed = (which: Tab) =>
    data.taxes
      .filter((t) => (t.kind === "GROUP") === (which === "groups") && t.name.toLowerCase().includes(query))
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.rate - b.rate || a.name.localeCompare(b.name));

  const list = (which: Tab) => {
    const taxes = listed(which);
    if (taxes.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">No tax found</p>;
    return (
      <ul className="flex flex-col divide-y">
        {taxes.map((t) => {
          const parts = [t.cgstTaxId, t.sgstTaxId].flatMap((id) => (id ? [byId.get(id)] : []));
          const offPart = t.isActive ? parts.find((p) => p && !p.isActive) : undefined;
          return (
            <li key={t.id} className="flex min-h-14 items-center gap-2 py-1.5">
              <div className={cn("min-w-0 flex-1", !t.isActive && "text-muted-foreground")}>
                <p className="truncate text-base font-semibold">{t.name}</p>
                {parts.length > 0 && <p className="truncate text-xs text-muted-foreground">{parts.map((p) => p?.name).join(" + ")}</p>}
                {offPart && <p className="text-xs font-medium text-destructive">Hidden on bills: {offPart.name} is off</p>}
              </div>
              <span className={cn("shrink-0 font-semibold tabular-nums", !t.isActive && "text-muted-foreground")}>{t.rate}%</span>
              <button
                type="button"
                aria-label={`Edit ${t.name}`}
                onClick={() => setDialog({ tax: t })}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Pencil aria-hidden className="size-4" />
              </button>
              <Switch.Root
                checked={t.isActive}
                disabled={busyId !== null}
                onCheckedChange={() => toggle(t)}
                aria-label={`${t.name} is on`}
                className="relative flex h-7 w-12 shrink-0 cursor-pointer rounded-full bg-muted-foreground/40 p-0.5 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:opacity-60"
              >
                <Switch.Thumb className="size-6 rounded-full bg-white shadow transition-transform data-checked:translate-x-5" />
              </Switch.Root>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div>
      <PageHeader title="GST Tax List" backHref="/settings" />
      <div className="px-4 pb-6 md:px-8">
        <Card>
          <CardContent>
            <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
              <TabsList className="w-full group-data-horizontal/tabs:h-11">
                <TabsTrigger value="rates">Tax Rates</TabsTrigger>
                <TabsTrigger value="groups">Tax Groups</TabsTrigger>
              </TabsList>
              <div className="my-3 flex gap-2">
                <Input
                  type="search"
                  aria-label="Search taxes"
                  placeholder="Search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-11 flex-1"
                />
                <Button type="button" className="h-11" onClick={() => setDialog({ tax: null })}>
                  <Plus aria-hidden className="size-4" />
                  Add Tax
                </Button>
              </div>
              {toggleError && <FormAlert className="mb-2">{toggleError}</FormAlert>}
              <TabsContent value="rates">{list("rates")}</TabsContent>
              <TabsContent value="groups">{list("groups")}</TabsContent>
            </Tabs>
            <p className="mt-3 text-xs text-muted-foreground">
              A tax that is off is not offered on new bills. Bills already made keep the tax they were saved with.
            </p>
          </CardContent>
        </Card>
      </div>
      {dialog && (
        <TaxDialog
          tax={dialog.tax}
          group={dialog.tax ? dialog.tax.kind === "GROUP" : tab === "groups"}
          taxes={data.taxes}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            await refresh();
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
