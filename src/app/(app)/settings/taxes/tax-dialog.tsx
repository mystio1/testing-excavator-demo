"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Field, FormAlert } from "@/components/bill/editor/form-parts";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Tax } from "./page";

/** Add or edit one tax: a single rate, or a CGST + SGST group. */
export function TaxDialog({
  tax,
  group,
  taxes,
  onClose,
  onSaved,
}: {
  tax: Tax | null;
  group: boolean;
  taxes: Tax[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(tax?.name ?? "");
  const [kind, setKind] = useState<string>(tax?.kind ?? "IGST");
  const [rate, setRate] = useState(tax ? String(tax.rate) : "");
  const [cgstTaxId, setCgst] = useState(tax?.cgstTaxId ?? "");
  const [sgstTaxId, setSgst] = useState(tax?.sgstTaxId ?? "");
  const halves = (k: "CGST" | "SGST") =>
    taxes.filter((t) => t.kind === k && (t.isActive || t.id === cgstTaxId || t.id === sgstTaxId)).sort((a, b) => a.rate - b.rate);
  const cgst = taxes.find((t) => t.id === cgstTaxId);
  const sgst = taxes.find((t) => t.id === sgstTaxId);

  const { error, pending, run } = useApiForm(async () => {
    const values = group ? { cgstTaxId, sgstTaxId } : kind === "EXEMPT" ? {} : { rate: Number(rate) };
    await apiFetch(tax ? `/api/settings/taxes/${tax.id}` : "/api/settings/taxes", {
      method: tax ? "PATCH" : "POST",
      body: JSON.stringify(
        tax ? { name, ...values, expectedVersion: tax.version } : { name, kind: group ? "GROUP" : kind, ...values },
      ),
    });
    await onSaved();
  });

  /** Both halves are always the same size, so choosing one fills in the other. */
  function chooseCgst(id: string) {
    setCgst(id);
    const picked = taxes.find((t) => t.id === id);
    const match = halves("SGST").find((t) => t.rate === picked?.rate);
    if (match) setSgst(match.id);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`${tax ? "Edit" : "Add"} Tax${group ? " Group" : ""}`}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(undefined);
          }}
        >
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={group ? "e.g. GST@18%" : "e.g. IGST@18%"}
                maxLength={60}
                required
                className="h-11"
              />
            )}
          </Field>
          {group ? (
            <>
              {(["CGST", "SGST"] as const).map((k) => (
                <Field key={k} label={`${k} Rate`}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      required
                      value={k === "CGST" ? cgstTaxId : sgstTaxId}
                      onChange={(e) => (k === "CGST" ? chooseCgst(e.target.value) : setSgst(e.target.value))}
                      className="h-11 min-w-0"
                    >
                      <option value="" disabled>
                        Choose
                      </option>
                      {halves(k).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
              ))}
              {cgst && sgst && <p className="text-sm font-semibold">Total {Math.round((cgst.rate + sgst.rate) * 1000) / 1000}%</p>}
            </>
          ) : (
            kind !== "EXEMPT" && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Type">
                  {(id) => (
                    <NativeSelect id={id} value={kind} disabled={!!tax} onChange={(e) => setKind(e.target.value)} className="h-11 min-w-0">
                      <option>CGST</option>
                      <option>SGST</option>
                      <option>IGST</option>
                    </NativeSelect>
                  )}
                </Field>
                <Field label="Rate %">
                  {(id) => (
                    <Input
                      id={id}
                      type="number"
                      min="0"
                      max="100"
                      step="any"
                      inputMode="decimal"
                      value={rate}
                      onChange={(e) => setRate(e.target.value)}
                      required
                      className="h-11"
                    />
                  )}
                </Field>
              </div>
            )
          )}
          {error && <FormAlert>{error}</FormAlert>}
          <Button type="submit" className="h-11" disabled={pending}>
            {pending ? "Saving..." : "Save"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
