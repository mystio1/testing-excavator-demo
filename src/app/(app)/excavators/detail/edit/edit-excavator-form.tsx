"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { ApiError, apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MachineBillingFields, readMachineBilling } from "@/components/billing-fields";
import { Card, CardContent } from "@/components/ui/card";
import { ArchiveButton } from "@/components/archive-button";

type Excavator = {
  id: string;
  name: string;
  machineNumber: string | null;
  brand: string | null;
  model: string | null;
  purchaseDate: Date | null;
  serviceIntervalHrs: number | null;
  machineType?: string | null;
  tonnage?: number | null;
  attachments?: unknown;
  hourlyRates?: unknown;
  minimumHours?: number | null;
  /** Optimistic-concurrency token: sent back as expectedVersion on save. */
  version: number;
};

export function EditExcavatorForm({
  excavator,
  defaultServiceIntervalHrs,
}: {
  excavator: Excavator;
  defaultServiceIntervalHrs: number;
}) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  // The version this form was opened with. SWR may refresh `excavator` in the
  // background (focus/reconnect) while the user is still typing; saving must
  // still be judged against what they actually started from.
  const [loadedVersion] = useState(excavator.version);
  const [conflict, setConflict] = useState(false);
  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    setConflict(false);
    try {
      await apiFetch(`/api/excavators/${excavator.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...body, expectedVersion: loadedVersion }),
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === "RESOURCE_MODIFIED") setConflict(true);
      throw e;
    }
  });
  const { run: runArchive } = useApiForm(async () => {
    await apiFetch(`/api/excavators/${excavator.id}`, { method: "DELETE" });
  });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const ok = await run({
      name: fd.get("name"),
      machineNumber: fd.get("machineNumber"),
      brand: fd.get("brand"),
      model: fd.get("model"),
      purchaseDate: fd.get("purchaseDate"),
      serviceIntervalHrs: fd.get("serviceIntervalHrs") || undefined,
      ...readMachineBilling(fd, excavator),
    });
    if (ok) {
      await mutate((key) => typeof key === "string" && key.startsWith("/api/excavators"));
      router.push(`/excavators/detail?id=${excavator.id}`);
    }
  }

  async function handleArchive() {
    const ok = await runArchive(undefined);
    if (ok) router.push("/excavators");
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="name" className="text-base">
                Machine Name
              </Label>
              <Input id="name" name="name" defaultValue={excavator.name} required className="h-12 text-base" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="machineNumber" className="text-base">
                Machine / Registration Number (Optional)
              </Label>
              <Input
                id="machineNumber"
                name="machineNumber"
                defaultValue={excavator.machineNumber ?? ""}
                className="h-12 text-base"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="brand" className="text-base">
                  Brand
                </Label>
                <Input id="brand" name="brand" defaultValue={excavator.brand ?? ""} className="h-12 text-base" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="model" className="text-base">
                  Model
                </Label>
                <Input id="model" name="model" defaultValue={excavator.model ?? ""} className="h-12 text-base" />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="purchaseDate" className="text-base">
                Purchase Date
              </Label>
              <Input
                id="purchaseDate"
                name="purchaseDate"
                type="date"
                defaultValue={excavator.purchaseDate ? new Date(excavator.purchaseDate).toISOString().slice(0, 10) : ""}
                className="h-12 text-base"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="serviceIntervalHrs" className="text-base">
                Basic Service Interval (Hours)
              </Label>
              <Input
                id="serviceIntervalHrs"
                name="serviceIntervalHrs"
                type="number"
                step="1"
                min="1"
                defaultValue={excavator.serviceIntervalHrs ?? ""}
                placeholder={String(defaultServiceIntervalHrs)}
                className="h-12 text-base"
              />
            </div>
            <MachineBillingFields machine={excavator} />
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
            {conflict && (
              <Button type="button" variant="outline" className="h-11" onClick={() => window.location.reload()}>
                Reload latest version
              </Button>
            )}
            <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
              {pending ? "Saving..." : "Save Changes"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <ArchiveButton onArchive={handleArchive} itemName={excavator.name} />
    </div>
  );
}
