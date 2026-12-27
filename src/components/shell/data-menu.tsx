"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Capacitor } from "@capacitor/core";
import { CloudUpload, Headset, History, Loader2, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiFetch, apiUrl } from "@/lib/api-client";
import { BACKUP_FORMAT, BACKUP_MAX_BYTES } from "@/lib/backup-file";
import { blobToBase64 } from "@/lib/bill-pdf";
import { FileSaver } from "@/lib/native/file-saver";

type Chosen = { text: string; name: string; createdAt: Date; business: string; counts: [string, number][] };

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

async function downloadBackup() {
  const res = await fetch(apiUrl("/api/settings/backup"), { credentials: "include" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Could not make the backup. Please try again.");
  }
  const blob = await res.blob();
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  // The time is in the name so that a second backup on the same day never replaces the first.
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const filename = `trackmarg-backup-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.json`;
  if (Capacitor.isNativePlatform()) {
    // The share sheet, so the file can be kept in Drive, WhatsApp or Files.
    await FileSaver.shareFile({ data: await blobToBase64(blob), filename, mimeType: "application/json" });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function readBackup(file: File): Promise<Chosen> {
  if (file.size > BACKUP_MAX_BYTES) throw new Error("This file is too large to be a TrackMarg backup.");
  const text = await file.text();
  let data: {
    format?: unknown;
    createdAt?: unknown;
    business?: { name?: unknown };
    tables?: Record<string, unknown[] | undefined>;
  } | null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  const createdAt = new Date(String(data?.createdAt));
  if (data?.format !== BACKUP_FORMAT || !data.tables || Number.isNaN(createdAt.getTime())) {
    throw new Error("This is not a TrackMarg backup file.");
  }
  const { tables } = data;
  const count = (table: string) => tables[table]?.length ?? 0;
  return {
    text,
    name: file.name,
    createdAt,
    business: String(data.business?.name ?? ""),
    counts: [
      ["Machines", count("Excavator")],
      ["Customers", count("Customer")],
      ["Operators", count("Operator")],
      ["Work records", count("WorkSession")],
      ["Bills", count("Bill")],
      ["Payments", count("Payment")],
    ],
  };
}

/** The gear in the header: Backup Data and Restore Data. `settingsLink` adds the Settings page, which
 * has no other entry on a phone. */
export function DataMenu({ settingsLink = false }: { settingsLink?: boolean }) {
  const [backingUp, setBackingUp] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);

  async function backup() {
    setBackingUp(true);
    try {
      await downloadBackup();
    } catch (error) {
      window.alert(messageOf(error, "Could not make the backup. Please try again."));
    } finally {
      setBackingUp(false);
    }
  }

  const item = "min-h-12 gap-3 px-3 text-base font-semibold";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={backingUp ? "Making backup" : "Backup, restore and settings"}
          className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {backingUp ? <Loader2 className="size-5 animate-spin" /> : <Settings className="size-5" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="w-52">
          <DropdownMenuItem className={item} disabled={backingUp} onClick={backup}>
            <CloudUpload className="size-5 text-primary-text" />
            Backup Data
          </DropdownMenuItem>
          <DropdownMenuItem className={item} disabled={backingUp} onClick={() => setRestoreOpen(true)}>
            <History className="size-5 text-working" />
            Restore Data
          </DropdownMenuItem>
          {settingsLink && (
            <DropdownMenuItem className={item} render={<Link href="/settings" />}>
              <Settings className="size-5 text-muted-foreground" />
              Settings
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className={item} render={<Link href="/help" />}>
            <Headset className="size-5 text-info" />
            Help &amp; Support
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RestoreDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
    </>
  );
}

function RestoreDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<"backup" | "restore" | null>(null);
  const [saved, setSaved] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function change(next: boolean) {
    if (busy) return;
    // Every screen still shows the old records.
    if (done) return window.location.reload();
    setChosen(null);
    setAgreed(false);
    setSaved(false);
    setError(null);
    onOpenChange(next);
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setAgreed(false);
    setChosen(null);
    try {
      setChosen(await readBackup(file));
    } catch (err) {
      setError(messageOf(err, "Could not read this file."));
    }
    // Choosing the same file again must still fire a change.
    if (input.current) input.current.value = "";
  }

  async function run(kind: "backup" | "restore", action: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(messageOf(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  const backupFirst = () =>
    run("backup", async () => {
      await downloadBackup();
      setSaved(true);
    });
  const restore = (text: string) =>
    run("restore", async () => {
      await apiFetch("/api/settings/backup/restore", { method: "POST", body: text });
      setDone(true);
    });

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{done ? "Data restored" : "Restore Data"}</DialogTitle>
        </DialogHeader>
        {done ? (
          <>
            <p role="status">Your records are back as they were in the backup.</p>
            <Button type="button" size="lg" className="h-12 text-base" onClick={() => window.location.reload()}>
              OK
            </Button>
          </>
        ) : (
          <>
            <input ref={input} type="file" accept=".json,application/json" aria-label="Backup file" className="hidden" onChange={pick} />
            {!chosen && <p className="text-muted-foreground">Choose a backup file you saved earlier with Backup Data.</p>}
            <Button type="button" variant="outline" size="lg" className="h-12 text-base" disabled={!!busy} onClick={() => input.current?.click()}>
              {chosen ? "Choose another file" : "Choose backup file"}
            </Button>
            {chosen && (
              <>
                <div className="rounded-lg border p-3">
                  <p className="font-semibold break-words">{chosen.business || chosen.name}</p>
                  <p className="text-muted-foreground">
                    Backup of {chosen.createdAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1">
                    {chosen.counts.map(([label, n]) => (
                      <div key={label} className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="font-semibold tabular-nums">{n}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <p className="text-destructive">
                  This replaces all current records. Anything added or changed after this backup will be removed.
                </p>
                <Button type="button" variant="outline" size="lg" className="h-12 text-base" disabled={!!busy} onClick={backupFirst}>
                  {busy === "backup" ? "Making backup..." : saved ? "Current data backed up" : "Back up current data first"}
                </Button>
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={agreed}
                    disabled={!!busy}
                    onChange={(e) => setAgreed(e.target.checked)}
                  />
                  I understand the current records will be replaced
                </label>
                <Button
                  type="button"
                  variant="destructive"
                  size="lg"
                  className="h-12 text-base"
                  disabled={!agreed || !!busy}
                  onClick={() => restore(chosen.text)}
                >
                  {busy === "restore" ? "Restoring... please wait" : "Restore"}
                </Button>
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
