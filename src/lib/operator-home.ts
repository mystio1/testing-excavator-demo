import type { DueReading } from "@/lib/services/monthly";
import type { OperatorLang } from "@/lib/i18n/operator";
import { localRequestId, type OutboxItem } from "@/lib/operator-outbox";

export type DailyLog = {
  id: string;
  date: Date;
  startHourMeter: number | null;
  endHourMeter: number | null;
  hoursWorked: number;
  status: string;
  /** "ADMIN" when the owner entered the reading, "OPERATOR" when this operator did. */
  source?: string;
  kind?: "WORK" | "DIESEL_ONLY";
  dieselLiters?: number | null;
  createdAt?: Date;
  /** Saved on this phone, not on the server yet. */
  waiting?: boolean;
};
export type WorkRequest = {
  id: string;
  /** "ADMIN" when the owner entered the job rather than this operator. */
  source?: string;
  status: string;
  startDate: Date;
  startHourMeter: number;
  endDate: Date | null;
  endHourMeter: number | null;
  siteName: string | null;
  attachment: string | null;
  dieselLiters: number | null;
  dieselDate: Date | null;
  notes: string | null;
  rejectionNote: string | null;
  createdAt?: Date;
  /** When the operator submitted (the work dates above are when it was DONE). */
  submittedAt?: Date | null;
  /** Saved on this phone, not on the server yet. */
  waiting?: boolean;
};
export type HomeData = {
  operatorLang: OperatorLang;
  excavator: {
    id: string;
    name: string;
    machineNumber: string | null;
    currentHourMeter: number;
    currentSite: { name: string } | null;
  } | null;
  activeSession: {
    id: string;
    startHourMeter: number;
    customer: { name: string };
    site: { name: string };
    dailyLogs: DailyLog[];
  } | null;
  openRequests: WorkRequest[];
  recentRequests: WorkRequest[];
  /** Where the operator's next job starts: the machine's last ending reading, work waiting
   * for approval included. */
  latestEndMeter: number;
  /** The month-end reading a monthly hire is waiting for. */
  monthlyReading?: DueReading | null;
};

const num = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));
const day = (v: unknown) => (typeof v === "string" && v ? new Date(v) : null);
const text = (v: unknown) => (typeof v === "string" && v ? v : null);

/** The operator's screen as it will be once the entries still on the phone are sent, so the next
 * entry starts from the right reading and a job started offline can also be ended offline. */
export function withOutbox(home: HomeData, items: OutboxItem[]): HomeData {
  return items.reduce(applyItem, home);
}

function applyItem(home: HomeData, item: OutboxItem): HomeData {
  const { body } = item;
  const savedAt = new Date(item.savedAt);

  if (item.kind === "start") {
    const id = item.requestId ?? localRequestId(item.key);
    if (!home.excavator || home.openRequests.some((r) => r.id === id)) return home;
    const startHourMeter = Number(body.startHourMeter);
    const request: WorkRequest = {
      id,
      status: "ACTIVE",
      startDate: day(body.startDate) ?? savedAt,
      startHourMeter,
      endDate: null,
      endHourMeter: null,
      siteName: text(body.siteName) ?? home.excavator.currentSite?.name ?? null,
      attachment: text(body.attachment),
      dieselLiters: num(body.dieselLiters),
      dieselDate: day(body.dieselDate),
      notes: text(body.notes),
      rejectionNote: null,
      createdAt: savedAt,
      waiting: true,
    };
    return {
      ...home,
      excavator: { ...home.excavator, currentHourMeter: startHourMeter },
      openRequests: [request, ...home.openRequests],
    };
  }

  if (item.kind === "end") {
    const endHourMeter = Number(body.endHourMeter);
    const job = home.openRequests.find((r) => r.id === body.requestId);
    // PENDING already: the server has it and this entry is only waiting to be taken off the list.
    if (!job || job.status === "PENDING") return home;
    const ended: WorkRequest = {
      ...job,
      status: "PENDING",
      endHourMeter,
      endDate: day(body.endDate) ?? job.startDate,
      attachment: text(body.attachment) ?? job.attachment,
      dieselLiters: num(body.dieselLiters),
      dieselDate: num(body.dieselLiters) ? day(body.dieselDate) : null,
      notes: text(body.notes),
      submittedAt: savedAt,
      waiting: true,
    };
    return {
      ...home,
      latestEndMeter: Math.max(home.latestEndMeter, endHourMeter),
      openRequests: home.openRequests.map((r) => (r.id === job.id ? ended : r)),
    };
  }

  // A day's reading or diesel, shown with the running job's readings.
  const session = home.activeSession;
  const date = day(body.date);
  if (!session || !date || (item.kind === "reading" && body.workSessionId !== session.id)) return home;
  if (session.dailyLogs.some((l) => l.status !== "REJECTED" && l.date.getTime() === date.getTime())) return home;
  const log: DailyLog = {
    id: item.key,
    date,
    startHourMeter: num(body.startHourMeter),
    endHourMeter: num(body.endHourMeter),
    hoursWorked: item.hours ?? 0,
    status: "PENDING",
    source: "OPERATOR",
    kind: item.kind === "diesel" ? "DIESEL_ONLY" : "WORK",
    dieselLiters: num(body.dieselLiters),
    createdAt: savedAt,
    waiting: true,
  };
  const dailyLogs = [log, ...session.dailyLogs].sort((a, b) => b.date.getTime() - a.date.getTime());
  return { ...home, activeSession: { ...session, dailyLogs } };
}
