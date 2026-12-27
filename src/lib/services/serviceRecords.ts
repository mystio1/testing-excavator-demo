import { businessDay } from "@/lib/monthly";
import { completionSchema, type Completion } from "@/lib/validation/serviceRecord";
import { db } from "@/lib/db";
import { fail } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { round2, sum } from "@/lib/money";
import { isStale, resourceModified, withTx, type Tx } from "@/lib/tx";
import { lockOwnedExcavator, roundHours } from "@/lib/services/workSessions";
import { NOT_ACTIONED, type AddComponentInput, type CreateServiceRecordInput, type UpdateServiceRecordInput } from "@/lib/validation/serviceRecord";

// Inspect/Service-trigger hours sourced from the general 20-ton excavator
// maintenance interval guide (OEM-independent planning reference). Where the
// guide gives a range (e.g. "50-100 h"), the lower/more conservative bound is
// used. Components that are condition- or event-based rather than hour-based
// (O-Rings, Cleaning, Repair) are intentionally left without an interval —
// see the "never fabricate an interval" rule in createServiceRecord below.
const GUIDE_INTERVAL_HOURS: Record<string, number> = {
  "Engine Oil": 500,
  "Oil Filter": 500,
  "Fuel Filter": 500,
  "Air Filter": 250,
  Coolant: 500,
  "Fan Belt": 250,
  "Engine Belt": 250,
  "Starter Motor": 500,
  Alternator: 500,
  Turbocharger: 1000,
  Injector: 1000,
  "Fuel Pump": 500,
  "Water Pump": 1000,
  "Hydraulic Oil": 250,
  "Hydraulic Filter": 1000,
  "Hydraulic Pump": 500,
  "Hydraulic Cylinder": 500,
  "Hydraulic Hose": 250,
  "Hydraulic Motor": 500,
  "Control Valve": 500,
  Seals: 500,
  "Track Chain": 250,
  "Track Pad": 250,
  "Track Roller": 250,
  "Carrier Roller": 250,
  Idler: 250,
  Sprocket: 250,
  "Track Tensioner": 250,
  "Boom Cylinder": 250,
  "Arm Cylinder": 250,
  "Bucket Cylinder": 250,
  "Boom Pins": 250,
  "Arm Pins": 250,
  Bushings: 250,
  "Bucket Teeth": 50,
  "Bucket Adapter": 50,
  "Bucket Pins": 250,
  "Cutting Edge": 250,
  Battery: 250,
  Wiring: 250,
  Sensors: 500,
  Lights: 250,
  Horn: 500,
  "Ignition System": 500,
  Fuse: 250,
  Seat: 500,
  AC: 500,
  "Control Lever": 500,
  "Display Panel": 500,
  Door: 500,
  Wiper: 250,
  Greasing: 50,
  "General Inspection": 250,
  Welding: 500,
  Other: 250,
};

export const DEFAULT_COMPONENT_LIBRARY: { name: string; category: string; defaultIntervalHours: number | null }[] = [
  // Engine
  ...[
    "Engine Oil",
    "Oil Filter",
    "Fuel Filter",
    "Air Filter",
    "Coolant",
    "Fan Belt",
    "Engine Belt",
    "Starter Motor",
    "Alternator",
    "Turbocharger",
    "Injector",
    "Fuel Pump",
    "Water Pump",
  ].map((name) => ({ name, category: "Engine" })),
  // Hydraulic System
  ...[
    "Hydraulic Oil",
    "Hydraulic Filter",
    "Hydraulic Pump",
    "Hydraulic Cylinder",
    "Hydraulic Hose",
    "Hydraulic Motor",
    "Control Valve",
    "Seals",
    "O-Rings",
  ].map((name) => ({ name, category: "Hydraulic System" })),
  // Undercarriage
  ...["Track Chain", "Track Pad", "Track Roller", "Carrier Roller", "Idler", "Sprocket", "Track Tensioner"].map(
    (name) => ({ name, category: "Undercarriage" }),
  ),
  // Boom and Arm
  ...["Boom Cylinder", "Arm Cylinder", "Bucket Cylinder", "Boom Pins", "Arm Pins", "Bushings"].map((name) => ({
    name,
    category: "Boom and Arm",
  })),
  // Bucket
  ...["Bucket Teeth", "Bucket Adapter", "Bucket Pins", "Cutting Edge"].map((name) => ({ name, category: "Bucket" })),
  // Electrical System
  ...["Battery", "Wiring", "Sensors", "Lights", "Horn", "Ignition System", "Fuse"].map((name) => ({
    name,
    category: "Electrical System",
  })),
  // Cabin
  ...["Seat", "AC", "Control Lever", "Display Panel", "Door", "Wiper"].map((name) => ({ name, category: "Cabin" })),
  // Other
  ...["Greasing", "General Inspection", "Cleaning", "Welding", "Repair", "Other"].map((name) => ({
    name,
    category: "Other",
  })),
].map((c) => ({ ...c, defaultIntervalHours: GUIDE_INTERVAL_HOURS[c.name] ?? null }));

export async function seedDefaultComponents(businessId: string) {
  await db.serviceItem.createMany({
    data: DEFAULT_COMPONENT_LIBRARY.map((c) => ({
      businessId,
      name: c.name,
      category: c.category,
      isDefault: true,
      defaultIntervalHours: c.defaultIntervalHours,
    })),
  });
}

export async function listComponentCatalog(businessId: string) {
  const items = await db.serviceItem.findMany({
    where: { businessId },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });

  const grouped = new Map<string, typeof items>();
  for (const item of items) {
    const list = grouped.get(item.category) ?? [];
    list.push(item);
    grouped.set(item.category, list);
  }
  return Array.from(grouped.entries()).map(([category, components]) => ({ category, components }));
}

export async function createCustomComponent(businessId: string, input: AddComponentInput) {
  return db.serviceItem.create({
    data: { businessId, name: input.name, category: input.category, isDefault: false },
  });
}

/** The "Previous Service Summary" / smart-suggestions panel: what happened
 * to each component last time, flagging anything Not Done / Not Required so
 * it resurfaces until it's actually addressed. */
export async function getPreviousServiceSummary(businessId: string, excavatorId: string) {
  const lastRecord = await db.serviceRecord.findFirst({
    where: { businessId, excavatorId },
    orderBy: [{ serviceDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    include: { items: { include: { serviceItem: true } } },
  });

  if (!lastRecord) return { lastRecord: null, items: [], flagged: [] };

  const items = lastRecord.items.map((item) => ({
    id: item.id,
    serviceItemId: item.serviceItemId,
    name: item.serviceItem.name,
    category: item.serviceItem.category,
    action: item.action,
    notes: item.notes,
  }));

  const flagged = items.filter((i) => NOT_ACTIONED.has(i.action));

  return { lastRecord: { id: lastRecord.id, serviceDate: lastRecord.serviceDate }, items, flagged };
}

// One machine's service history is small (a handful of records a year); the
// cap only keeps a pathological backlog from becoming an unbounded response.
const HISTORY_CAP = 500;

export async function getComponentHistory(businessId: string, excavatorId: string, serviceItemId: string) {
  return db.serviceRecordItem.findMany({
    where: { serviceItemId, serviceRecord: { businessId, excavatorId } },
    orderBy: [{ serviceRecord: { serviceDate: "desc" } }, { id: "desc" }],
    take: HISTORY_CAP,
    include: { serviceRecord: { select: { serviceDate: true, hourMeterAtService: true } } },
  });
}

export async function getReplacementHistory(businessId: string, excavatorId: string) {
  return db.serviceRecordItem.findMany({
    where: { action: "Replaced", serviceRecord: { businessId, excavatorId } },
    orderBy: [{ serviceRecord: { serviceDate: "desc" } }, { id: "desc" }],
    take: HISTORY_CAP,
    include: {
      serviceItem: { select: { name: true, category: true } },
      serviceRecord: { select: { id: true, version: true, serviceType: true, serviceDate: true, hourMeterAtService: true } },
    },
  });
}

export async function listServiceHistory(businessId: string, excavatorId: string) {
  return db.serviceRecord.findMany({
    where: { businessId, excavatorId },
    orderBy: [{ serviceDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: HISTORY_CAP,
    include: { items: { include: { serviceItem: true } } },
  });
}

/** The first hour any of the parts worked on is due again; null when none has an interval. */
function earliestDue(meter: number, items: { serviceItemId: string; action: string }[], intervalById: Map<string, number | null>) {
  const intervals = items.filter((i) => !NOT_ACTIONED.has(i.action)).flatMap((i) => intervalById.get(i.serviceItemId) ?? []);
  return intervals.length ? roundHours(meter + Math.min(...intervals)) : null;
}

// Component schedules remain independent of the main interval.
export async function createServiceRecord(
  businessId: string,
  actor: AuditActor,
  input: CreateServiceRecordInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    if (!(await lockOwnedExcavator(tx, businessId, input.excavatorId))) return fail("NOT_FOUND", "Machine not found");
    const excavator = await tx.excavator.findFirst({ where: { id: input.excavatorId, businessId } });
    if (!excavator) return fail("NOT_FOUND", "Machine not found");

    // Every component must be this business's own catalog entry — a record
    // must never link to another tenant's ServiceItem by guessed id.
    const itemIds = [...new Set(input.items.map((i) => i.serviceItemId))];
    const serviceItems = await tx.serviceItem.findMany({ where: { id: { in: itemIds }, businessId } });
    if (serviceItems.length !== itemIds.length) return fail("NOT_FOUND", "One or more components were not found");
    const intervalById = new Map(serviceItems.map((s) => [s.id, s.defaultIntervalHours]));

    const hourMeterAtService = roundHours(input.hourMeterAtService);

    const nextServiceDueHour = earliestDue(hourMeterAtService, input.items, intervalById);

    // Money: every line is rounded to the paisa first and the record's cost is
    // the EXACT sum of those stored lines (Decimal arithmetic — 0.1 + 0.2 is
    // 0.3), so the header total always equals what the lines add up to.
    const lineCosts = input.items.map((i) => round2(i.cost ?? 0));
    const totalCost = sum(lineCosts);

    const record = await tx.serviceRecord.create({
      data: {
        businessId,
        excavatorId: input.excavatorId,
        serviceType: "GENERAL",
        serviceDate: new Date(input.serviceDate),
        hourMeterAtService,
        cost: totalCost,
        notes: input.notes || null,
        nextServiceDueHour,
        items: {
          create: input.items.map((i, index) => ({
            serviceItemId: i.serviceItemId,
            action: i.action,
            done: !NOT_ACTIONED.has(i.action),
            cost: lineCosts[index],
            brand: i.brand || null,
            notes: i.notes || null,
          })),
        },
      },
      include: { items: true },
    });

    let excavatorMeter: { from: number; to: number } | null = null;
    if (hourMeterAtService > excavator.currentHourMeter) {
      await tx.excavator.update({
        where: { id: excavator.id, businessId },
        data: { currentHourMeter: hourMeterAtService, version: { increment: 1 } },
      });
      excavatorMeter = { from: excavator.currentHourMeter, to: hourMeterAtService };
    }

    // A service record carries a money cost, so it is part of the audit trail.
    await recordAudit(tx, {
      businessId,
      actor,
      action: "serviceRecord.create",
      entityType: "ServiceRecord",
      entityId: record.id,
      after: record,
      details: { excavatorId: excavator.id, totalCost: totalCost.toFixed(2), excavatorMeter },
    });

    return { record } as const;
  });
}

/** Corrects a saved service. Like adding one, a reading above the machine's meter moves the meter
 * up; a lower one never moves it back, because work recorded since then may rest on it. */
export async function updateServiceRecord(
  businessId: string,
  actor: AuditActor,
  excavatorId: string,
  recordId: string,
  input: UpdateServiceRecordInput,
) {
  return withTx(undefined, async (tx) => {
    // The machine's lock also serializes edits of its service records.
    if (!(await lockOwnedExcavator(tx, businessId, excavatorId))) return fail("NOT_FOUND", "Machine not found");
    const before = await tx.serviceRecord.findFirst({ where: { id: recordId, businessId, excavatorId }, include: { items: true } });
    if (!before) return fail("NOT_FOUND", "Service record not found");
    if (isStale(before.version, input.expectedVersion)) return resourceModified("service record");

    const basic = before.serviceType === "BASIC_INTERVAL";
    const meter = roundHours(input.hourMeterAtService);
    const changes = new Map(input.items.map((i) => [i.id, i]));
    if ([...changes.keys()].some((id) => !before.items.some((i) => i.id === id))) return fail("NOT_FOUND", "Part not found in this service");
    if (basic && input.items.some((i) => i.serviceItemId !== undefined || i.action !== undefined || i.cost !== undefined)) {
      return fail("VALIDATION_FAILED", "The parts of a basic service are fixed. Change its total cost instead.");
    }
    if (!basic && input.cost !== undefined) return fail("VALIDATION_FAILED", "Change the cost of each part. The total is worked out from them.");
    if (basic && meter !== before.hourMeterAtService) {
      const duplicate = await tx.serviceRecord.findFirst({
        where: { businessId, excavatorId, serviceType: "BASIC_INTERVAL", hourMeterAtService: meter, id: { not: recordId } },
      });
      if (duplicate) return fail("CONFLICT", "Another basic service is already saved at this reading.");
    }

    const items = before.items.map((item) => {
      const change = changes.get(item.id);
      const action = change?.action ?? item.action;
      return {
        id: item.id,
        serviceItemId: change?.serviceItemId ?? item.serviceItemId,
        action,
        done: !NOT_ACTIONED.has(action),
        cost: change?.cost === undefined ? item.cost : round2(change.cost),
        brand: change?.brand === undefined ? item.brand : change.brand || null,
        notes: change?.notes === undefined ? item.notes : change.notes || null,
      };
    });
    const itemIds = [...new Set(items.map((i) => i.serviceItemId))];
    const catalog = await tx.serviceItem.findMany({ where: { id: { in: itemIds }, businessId } });
    if (catalog.length !== itemIds.length) return fail("NOT_FOUND", "One or more components were not found");

    for (const { id, ...data } of items) if (changes.has(id)) await tx.serviceRecordItem.update({ where: { id }, data });
    const after = await tx.serviceRecord.update({
      where: { id: recordId },
      data: {
        serviceDate: new Date(input.serviceDate),
        hourMeterAtService: meter,
        notes: input.notes === undefined ? undefined : input.notes || null,
        cost: basic ? (input.cost === undefined ? undefined : round2(input.cost)) : sum(items.map((i) => i.cost)),
        // A basic service keeps the interval it was made with.
        nextServiceDueHour: basic
          ? before.nextServiceDueHour && roundHours(before.nextServiceDueHour - before.hourMeterAtService + meter)
          : earliestDue(meter, items, new Map(catalog.map((c) => [c.id, c.defaultIntervalHours]))),
        version: { increment: 1 },
      },
      include: { items: true },
    });

    const machine = await tx.excavator.findUniqueOrThrow({ where: { id: excavatorId } });
    const excavatorMeter = meter > machine.currentHourMeter ? { from: machine.currentHourMeter, to: meter } : null;
    if (excavatorMeter) {
      await tx.excavator.update({ where: { id: excavatorId, businessId }, data: { currentHourMeter: meter, version: { increment: 1 } } });
    }
    await recordAudit(tx, {
      businessId, actor, action: "serviceRecord.update", entityType: "ServiceRecord", entityId: recordId,
      before, after, details: { excavatorId, excavatorMeter },
    });
    return { id: recordId, version: after.version } as const;
  });
}

export async function completeBasicService(businessId: string, actor: AuditActor, excavatorId: string, body: Completion) {
  const input = completionSchema.parse(body);
  return withTx(undefined, async tx => {
    if (!await lockOwnedExcavator(tx, businessId, excavatorId)) return fail("NOT_FOUND", "Machine not found");
    const machine = await tx.excavator.findFirst({
      where: { id: excavatorId, businessId, isArchived: false },
      include: { business: { select: { defaultServiceIntervalHrs: true } } },
    });
    if (!machine) return fail("NOT_FOUND", "Machine not found");
    const reading = machine.currentHourMeter;
    if (reading !== input.expectedMeter) return fail("CONFLICT", "The meter changed. Refresh and confirm the new reading.");
    const duplicate = await tx.serviceRecord.findFirst({
      where: { businessId, excavatorId, serviceType: "BASIC_INTERVAL", hourMeterAtService: reading },
    });
    if (duplicate) return fail("CONFLICT", "Basic service already completed at this reading.");
    const names = ["Engine Oil", "Oil Filter", "Fuel Filter"];
    if (input.airFilter) names.push("Air Filter");
    if (input.wearParts) names.push("Wear Parts");
    const items = [];
    for (const name of names) {
      const item = await tx.serviceItem.findFirst({ where: { businessId, name }, orderBy: { isDefault: "desc" } })
        ?? await tx.serviceItem.create({ data: { businessId, name, category: name === "Wear Parts" ? "Other" : "Engine" } });
      items.push({ serviceItemId: item.id, action: "Replaced", done: true, cost: 0 });
    }
    const interval = machine.serviceIntervalHrs ?? machine.business.defaultServiceIntervalHrs;
    const record = await tx.serviceRecord.create({
      data: {
        businessId, excavatorId, serviceType: "BASIC_INTERVAL", serviceDate: new Date(businessDay()),
        hourMeterAtService: reading, nextServiceDueHour: roundHours(reading + interval),
        notes: input.notes || null, cost: round2(input.cost), items: { create: items },
      },
      include: { items: true },
    });
    await recordAudit(tx, { businessId, actor, action: "serviceRecord.create", entityType: "ServiceRecord",
      entityId: record.id, after: record, details: { excavatorId, interval, checklist: names } });
    return { record } as const;
  });
}
