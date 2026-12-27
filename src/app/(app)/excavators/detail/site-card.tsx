"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { MapPin } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function SiteCard({
  excavatorId,
  currentSiteName,
  siteOptions,
}: {
  excavatorId: string;
  currentSiteName: string | null;
  siteOptions: { id: string; name: string; status?: string }[];
}) {
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);
  // "Add new site" swaps the dropdown for a name box; the PATCH finds or
  // creates the site by name either way.
  const [addingNew, setAddingNew] = useState(false);
  const [site, setSite] = useState<string | null>(null);
  const groups = SITE_GROUPS.map((g) => ({
    ...g,
    sites: siteOptions.filter((s) => g.statuses.includes(s.status ?? "ACTIVE")),
  })).filter((g) => g.sites.length > 0);
  const { error, pending, run } = useApiForm(async (siteName: string) => {
    await apiFetch(`/api/excavators/${excavatorId}/site`, { method: "PATCH", body: JSON.stringify({ siteName }) });
    await mutate(`/api/excavators/${excavatorId}`);
  });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const siteName = (addingNew ? String(fd.get("newSiteName") ?? "") : (site ?? "")).trim();
    if (await run(siteName)) setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // No saved sites yet → go straight to typing a new one.
        if (next) {
          setAddingNew(siteOptions.length === 0);
          setSite(siteOptions.find((s) => s.name === currentSiteName)?.name ?? null);
        }
        setOpen(next);
      }}
    >
      <div className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary-text">
            <MapPin className="size-5" />
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Site Location</p>
            <p className="font-bold">{currentSiteName ?? "Not set"}</p>
          </div>
        </div>
        <DialogTrigger render={<Button size="sm" variant="secondary" />}>
          {currentSiteName ? "Change" : "Set"}
        </DialogTrigger>
      </div>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{currentSiteName ? "Change Site Location" : "Set Site Location"}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          This stays fixed for the machine until you (or an approved operator request) change it again — it won&rsquo;t
          reset day to day.
        </p>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={addingNew ? "newSiteName" : "siteName"} className="text-base">
              Site
            </Label>
            {!addingNew ? (
              <>
                <Select value={site} onValueChange={setSite}>
                  <SelectTrigger id="siteName" className="h-12! w-full bg-card px-3 text-base">
                    <SelectValue placeholder="Select a site" />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false} align="start" className="max-h-[min(22rem,var(--available-height))]">
                    {groups.map((g) => (
                      <SelectGroup key={g.label}>
                        <SelectLabel className="px-2 py-1.5 text-xs font-semibold">{g.label}</SelectLabel>
                        {g.sites.map((s) => (
                          <SelectItem key={s.id} value={s.name} className={cn("mb-0.5 min-h-11 py-2 pl-2 text-base", g.item)}>
                            <span aria-hidden className={cn("size-2 shrink-0 self-center rounded-full", g.dot)} />
                            <span className={cn("whitespace-normal break-words", g.name)}>{s.name}</span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  onClick={() => setAddingNew(true)}
                  className="self-start text-sm font-semibold text-primary-text"
                >
                  + Add New Site
                </button>
              </>
            ) : (
              <>
                <Input
                  id="newSiteName"
                  name="newSiteName"
                  placeholder="e.g. Wagholi"
                  required
                  className="h-12 text-base"
                  autoFocus
                />
                {siteOptions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAddingNew(false)}
                    className="self-start text-sm font-semibold text-muted-foreground"
                  >
                    Pick an existing site instead
                  </button>
                )}
              </>
            )}
          </div>

          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}

          <DialogFooter className="-mx-0 -mb-0 rounded-none border-0 bg-transparent p-0 sm:justify-stretch">
            <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending || (!addingNew && !site)}>
              {pending ? "Saving..." : "Save Site"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** List sections, in order: ongoing sites lightly highlighted, finished ones struck through
 * (they can still be picked). */
const SITE_GROUPS: { label: string; statuses: string[]; item?: string; dot: string; name?: string }[] = [
  { label: "Ongoing sites", statuses: ["ACTIVE"], item: "bg-working/10 font-medium", dot: "bg-working" },
  { label: "On hold", statuses: ["ON_HOLD"], dot: "bg-primary" },
  { label: "Completed sites", statuses: ["COMPLETED"], dot: "bg-muted-foreground/60", name: "text-muted-foreground line-through" },
];
