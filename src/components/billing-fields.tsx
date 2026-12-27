import { ATTACHMENT_VALUES } from "@/lib/attachments";
import { INDIAN_STATES } from "@/lib/indian-states";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/native-select";

/** Billing details added to the customer, machine and business forms. Each part has a reader that
 * turns the submitted form into the request body. */

const Item = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-2">
    <Label htmlFor={id} className="text-base">
      {label}
    </Label>
    {children}
  </div>
);

export function StateField({ defaultValue, hint }: { defaultValue?: string | null; hint: string }) {
  return (
    <Item id="state" label="State">
      <NativeSelect id="state" name="state" defaultValue={defaultValue ?? ""}>
        <option value="">Not set</option>
        {INDIAN_STATES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </NativeSelect>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </Item>
  );
}

export function CustomerBillingFields({ customer }: { customer?: { state?: string | null; paymentTermsDays?: number | null } }) {
  return (
    <>
      <StateField defaultValue={customer?.state} hint="On GST bills, another state than yours means IGST." />
      <Item id="paymentTermsDays" label="Payment Due After (Days)">
        <Input id="paymentTermsDays" name="paymentTermsDays" type="number" min="0" max="365" step="1" defaultValue={customer?.paymentTermsDays ?? ""} className="h-12 text-base" />
        <p className="text-sm text-muted-foreground">Sets the due date of new bills. Leave blank for no due date.</p>
      </Item>
    </>
  );
}

const optionalNumber = (v: FormDataEntryValue | null) => (v === null || v === "" ? null : Number(v));

export const readCustomerBilling = (fd: FormData) => ({
  state: fd.get("state") ?? "",
  paymentTermsDays: optionalNumber(fd.get("paymentTermsDays")),
});

type MachineBilling = {
  machineType?: string | null;
  tonnage?: number | null;
  /** JSON from the database: a list of names, or null. */
  attachments?: unknown;
  hourlyRates?: unknown;
  minimumHours?: number | null;
};

const attachmentsOf = (m?: MachineBilling) => (Array.isArray(m?.attachments) ? (m.attachments as string[]) : []);
const ratesOf = (m?: MachineBilling) => (m?.hourlyRates ?? {}) as Record<string, number>;

export function MachineBillingFields({ machine }: { machine?: MachineBilling }) {
  const rates = ratesOf(machine);
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <Item id="machineType" label="Machine Type">
          <Input id="machineType" name="machineType" list="machine-types" maxLength={60} placeholder="e.g. Excavator" defaultValue={machine?.machineType ?? ""} className="h-12 text-base" />
          <datalist id="machine-types">
            {["Excavator", "Backhoe Loader", "Loader", "Dumper", "Tipper", "Crane", "Roller"].map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Item>
        <Item id="tonnage" label="Tonnage">
          <Input id="tonnage" name="tonnage" type="number" min="0" max="1000" step="0.1" defaultValue={machine?.tonnage ?? ""} className="h-12 text-base" />
        </Item>
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-base font-medium">Attachments and Rate per Hour</legend>
        {ATTACHMENT_VALUES.map((a) => (
          <div key={a} className="flex items-center gap-3">
            <label className="flex min-h-12 flex-1 items-center gap-3">
              <input type="checkbox" name="attachments" value={a} defaultChecked={attachmentsOf(machine).includes(a)} className="size-5 shrink-0" />
              {a}
            </label>
            <Input name={`rate-${a}`} type="number" min="0" step="0.01" inputMode="decimal" aria-label={`${a} rate per hour`} placeholder="Rate" defaultValue={rates[a] ?? ""} className="h-12 w-32 text-base" />
          </div>
        ))}
        <p className="text-sm text-muted-foreground">Used on a bill when the site has no rate of its own.</p>
      </fieldset>
      <Item id="minimumHours" label="Minimum Hours per Day">
        <Input id="minimumHours" name="minimumHours" type="number" min="0" max="24" step="0.1" defaultValue={machine?.minimumHours ?? ""} className="h-12 text-base" />
        <p className="text-sm text-muted-foreground">A day with less work is billed as this many hours, and the bill says so. Leave blank for none.</p>
      </Item>
    </>
  );
}

export function readMachineBilling(fd: FormData, machine?: MachineBilling) {
  const known: readonly string[] = ATTACHMENT_VALUES;
  const others = Object.entries(ratesOf(machine)).filter(([name]) => !known.includes(name));
  return {
    machineType: fd.get("machineType") ?? "",
    tonnage: optionalNumber(fd.get("tonnage")),
    attachments: [...fd.getAll("attachments"), ...attachmentsOf(machine).filter((a) => !known.includes(a))],
    hourlyRates: Object.fromEntries([
      ...others,
      ...ATTACHMENT_VALUES.map((a) => [a, optionalNumber(fd.get(`rate-${a}`))] as const).filter(([, rate]) => rate !== null),
    ]),
    minimumHours: optionalNumber(fd.get("minimumHours")),
  };
}
