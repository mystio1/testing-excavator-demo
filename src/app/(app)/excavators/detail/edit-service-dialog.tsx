"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { Pencil } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { SERVICE_ACTIONS } from "@/lib/validation/serviceRecord";
import { Field, FormAlert } from "@/components/bill/editor/form-parts";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Part = { id: string; serviceItemId: string; name: string; action: string; cost: number; brand: string | null; notes: string | null };
type Props = {
  excavatorId: string;
  currentHourMeter: number;
  catalog: { id: string; name: string }[];
  /** Read out with "Edit", to tell the buttons apart. */
  label: string;
  record: {
    id: string;
    version: number;
    serviceType: string | null;
    serviceDate: string | Date;
    hourMeterAtService: number;
    /** Total and notes of the whole service; left out when editing one replaced part. */
    whole?: { cost: number; notes: string | null };
    parts: Part[];
  };
};

/** Corrects a saved service, or one part replaced in it. */
export function EditServiceDialog(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" className="h-11 px-3" aria-label={`Edit ${props.label}`} />}>
        <Pencil aria-hidden className="size-4" />
        Edit
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.record.whole ? "Edit Service" : "Edit Replacement"}</DialogTitle>
        </DialogHeader>
        <EditServiceForm {...props} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function EditServiceForm({ excavatorId, currentHourMeter, catalog, record, onSaved }: Props & { onSaved: () => void }) {
  const { mutate } = useSWRConfig();
  // The version this form opened with, so a change made elsewhere is reported, not overwritten.
  const [opened] = useState(record);
  const { whole, parts } = opened;
  const basic = opened.serviceType === "BASIC_INTERVAL";
  const [meter, setMeter] = useState(String(opened.hourMeterAtService));
  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    await apiFetch(`/api/excavators/${excavatorId}/service-records/${opened.id}`, { method: "PATCH", body: JSON.stringify(body) });
    await mutate((k) => typeof k === "string" && /^\/api\/(excavators|dashboard|alerts)/.test(k));
    onSaved();
  });

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const text = (name: string) => String(fd.get(name) ?? "");
    void run({
      serviceDate: text("serviceDate"),
      hourMeterAtService: Number(meter),
      ...(whole ? { notes: text("notes") } : {}),
      ...(whole && basic ? { cost: Number(text("cost")) } : {}),
      items: parts.map((p) => ({
        id: p.id,
        brand: text(`${p.id}.brand`),
        notes: text(`${p.id}.notes`),
        ...(basic ? {} : { serviceItemId: text(`${p.id}.part`), action: text(`${p.id}.action`), cost: Number(text(`${p.id}.cost`)) }),
      })),
      expectedVersion: opened.version,
    });
  }

  return (
    <form onSubmit={onSubmit} className="@container flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 @min-[302px]:grid-cols-2">
        <Field label="Service Date">
          {(id) => <Input id={id} name="serviceDate" type="date" required defaultValue={new Date(opened.serviceDate).toISOString().slice(0, 10)} className="h-11 px-2" />}
        </Field>
        <Field label="Machine Hours">
          {(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" required value={meter} onChange={(e) => setMeter(e.target.value)} className="h-11" />}
        </Field>
      </div>
      {!whole && <p className="text-sm text-muted-foreground">The date and hours are for the whole service this part was replaced in.</p>}
      {Number(meter) > currentHourMeter && (
        <p className="text-sm font-medium text-idle-foreground">
          This is above the machine&apos;s current meter ({currentHourMeter} hrs). Saving moves the machine&apos;s meter up to it.
        </p>
      )}

      {parts.map((p) => (
        <fieldset key={p.id} className="min-w-0 rounded-lg border p-3">
          <legend className="px-1 text-sm font-semibold">{p.name}</legend>
          <div className="grid grid-cols-1 gap-3 @min-[302px]:grid-cols-2">
            {!basic && (
              <>
                <Field label="Part" className="@min-[302px]:col-span-2">
                  {(id) => (
                    <NativeSelect id={id} name={`${p.id}.part`} defaultValue={p.serviceItemId} className="h-11 min-w-0">
                      {catalog.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <Field label="Work done">
                  {(id) => (
                    <NativeSelect id={id} name={`${p.id}.action`} defaultValue={p.action} className="h-11 min-w-0">
                      {SERVICE_ACTIONS.map((a) => (
                        <option key={a}>{a}</option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <Field label="Cost">
                  {(id) => <Input id={id} name={`${p.id}.cost`} type="number" min="0" step="0.01" inputMode="decimal" defaultValue={p.cost} className="h-11" />}
                </Field>
              </>
            )}
            <Field label="Brand (Optional)">
              {(id) => <Input id={id} name={`${p.id}.brand`} maxLength={200} defaultValue={p.brand ?? ""} className="h-11" />}
            </Field>
            <Field label="Notes (Optional)">
              {(id) => <Input id={id} name={`${p.id}.notes`} maxLength={1000} defaultValue={p.notes ?? ""} className="h-11" />}
            </Field>
          </div>
        </fieldset>
      ))}

      {whole && basic && (
        <Field label="Total cost">
          {(id) => <Input id={id} name="cost" type="number" min="0" step="0.01" inputMode="decimal" required defaultValue={whole.cost} className="h-11" />}
        </Field>
      )}
      {whole && (
        <Field label="Service notes (Optional)">
          {(id) => <Input id={id} name="notes" maxLength={1000} defaultValue={whole.notes ?? ""} className="h-11" />}
        </Field>
      )}
      {error && <FormAlert>{error}</FormAlert>}
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Saving..." : "Save Changes"}
      </Button>
    </form>
  );
}
