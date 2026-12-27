"use client";

import { Card, CardContent } from "@/components/ui/card";
import { DeductCheckbox, MoneyField } from "./form-parts";
import type { BillFields } from "./types";

type DeductKey = "deductTransport" | "deductFuel" | "deductExtra";
type ChargeKey = "transport" | "fuel" | "extra" | "bucket" | "breaker" | "discount";

/** Transport, fuel, extra and discount. Bucket/breaker charges only exist on
 * older bills, so those two fields appear only when the bill being edited had
 * them (`legacy`). */
export function ExtraCharges({
  fields,
  legacy,
  onChange,
  onDeductChange,
}: {
  fields: Pick<BillFields, ChargeKey | DeductKey>;
  legacy: { bucket: boolean; breaker: boolean };
  onChange: (key: ChargeKey, value: string) => void;
  onDeductChange: (key: DeductKey, checked: boolean) => void;
}) {
  return (
    <Card>
      <CardContent className="@container flex flex-col gap-4">
        <h2 className="text-base font-semibold">Extra Charges</h2>
        <div className="grid grid-cols-2 gap-4 @min-[480px]:grid-cols-3">
          <div className="flex min-w-0 flex-col">
            <MoneyField label="Transport" value={fields.transport} onChange={(v) => onChange("transport", v)} />
            <DeductCheckbox charge="transport" checked={fields.deductTransport} onChange={(v) => onDeductChange("deductTransport", v)} />
          </div>
          <div className="flex min-w-0 flex-col">
            <MoneyField label="Fuel" value={fields.fuel} onChange={(v) => onChange("fuel", v)} />
            <DeductCheckbox charge="fuel" checked={fields.deductFuel} onChange={(v) => onDeductChange("deductFuel", v)} />
          </div>
          <div className="flex min-w-0 flex-col">
            <MoneyField label="Extra" value={fields.extra} onChange={(v) => onChange("extra", v)} />
            <DeductCheckbox charge="extra" checked={fields.deductExtra} onChange={(v) => onDeductChange("deductExtra", v)} />
          </div>
          {legacy.bucket && (
            <MoneyField label="Bucket Charge" value={fields.bucket} onChange={(v) => onChange("bucket", v)} className="justify-start" />
          )}
          {legacy.breaker && (
            <MoneyField label="Breaker Charge" value={fields.breaker} onChange={(v) => onChange("breaker", v)} className="justify-start" />
          )}
          <MoneyField label="Discount" value={fields.discount} onChange={(v) => onChange("discount", v)} className="justify-start" />
        </div>
      </CardContent>
    </Card>
  );
}
