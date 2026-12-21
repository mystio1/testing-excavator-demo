import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { completeBasicService, createServiceRecord } from "@/lib/services/serviceRecords";
import { getExcavatorDetail } from "@/lib/services/excavators";
import { getAlerts } from "@/lib/services/dashboard";
import { changeRecovery, clearBusinessData, setBusinessFrozen } from "@/lib/services/support";
import { purgeExpired } from "@/lib/services/purgeExpired";
import { completionSchema } from "@/lib/validation/serviceRecord";
import { recoverySchema } from "@/lib/validation/support";
import { createTenant, cleanupTenant } from "../helpers/tenant";

afterAll(async () => { await db.$disconnect(); });

it("only a confirmed basic service advances the interval reference", async () => {
  const t = await createTenant();
  const { businessId, excavatorId, actor } = t;
  const where = { id: excavatorId };
  const status = async () => (await getExcavatorDetail(businessId, excavatorId))!.serviceStatus;
  try {
    await db.excavator.update({ where, data: { currentHourMeter: 1000 } });
    const input = { completeBasic: true, expectedMeter: 1000, cost: 900,
      engineOilAndFilter: true, fuelFilters: true, wearParts: false, airFilter: false } as const;
    expect(completionSchema.safeParse({ ...input, engineOilAndFilter: false }).success).toBe(false);
    expect(completionSchema.safeParse({ ...input, fuelFilters: false }).success).toBe(false);
    expect(await completeBasicService(businessId, actor, excavatorId, { ...input, expectedMeter: 999 })).toHaveProperty("error");
    const basic = await completeBasicService(businessId, actor, excavatorId, input);
    expect(basic).toMatchObject({ record: { serviceType: "BASIC_INTERVAL", hourMeterAtService: 1000, nextServiceDueHour: 1350 } });
    expect(await completeBasicService(businessId, actor, excavatorId, input)).toHaveProperty("error");
    expect((await db.excavator.findUniqueOrThrow({ where })).currentHourMeter).toBe(1000);
    await db.excavator.update({ where, data: { currentHourMeter: 1180 } });
    expect(await status()).toMatchObject({ lastBasicReading: 1000, nextDueHour: 1350, dueInHours: 170 });
    const pump = await db.serviceItem.create({ data: { businessId, name: "Hydraulic Pump", defaultIntervalHours: 20 } });
    await createServiceRecord(businessId, actor, { excavatorId, hourMeterAtService: 1200,
      serviceDate: "2026-10-01", items: [{ serviceItemId: pump.id, action: "Replaced", cost: 500 }] });
    expect(await status()).toMatchObject({ lastBasicReading: 1000, nextDueHour: 1350, dueInHours: 150 });
    await db.excavator.update({ where, data: { serviceIntervalHrs: 220 } });
    expect(await status()).toMatchObject({ nextDueHour: 1220, dueInHours: 20 });
    expect(JSON.stringify(await getAlerts(businessId))).toContain("basic service due in 20 hrs");
    expect(await db.serviceRecord.count({ where: { businessId } })).toBe(2);
  } finally { await cleanupTenant(businessId); }
});

it("protects the recovery window, restores access state and purges only after expiry", async () => {
  const { businessId, businessCode } = await createTenant();
  const registeredAt = (await db.business.findUniqueOrThrow({ where: { id: businessId } })).createdAt.toISOString();
  const input = { registeredAt, businessCode, confirmCode: businessCode, reason: "Test closure", action: "delete" } as const;
  const where = { id: businessId };
  try {
    expect(recoverySchema.safeParse({ ...input, confirmCode: "wrong" }).success).toBe(false);
    const start = Date.now();
    const { purgeAfter } = await changeRecovery(input, "test");
    expect(purgeAfter!.getTime() - start).toBeGreaterThanOrEqual(15 * 86400000);
    await expect(setBusinessFrozen(businessCode, false)).rejects.toThrow();
    await expect(clearBusinessData(businessCode)).rejects.toThrow();
    await purgeExpired(businessId);
    expect(await db.excavator.count({ where: { businessId } })).toBe(1);
    await changeRecovery({ ...input, action: "restore" }, "test");
    expect(await db.business.findUnique({ where })).toMatchObject({ frozen: false, purgeAfter: null });
    await setBusinessFrozen(businessCode, true);
    await changeRecovery(input, "test");
    await changeRecovery({ ...input, action: "restore" }, "test");
    expect(await db.business.findUnique({ where })).toMatchObject({ frozen: true });
    await changeRecovery(input, "test");
    await db.business.update({ where, data: { purgeAfter: new Date(Date.now() - 1000) } });
    await expect(changeRecovery({ ...input, action: "restore" }, "test")).rejects.toThrow();
    await purgeExpired(businessId);
    await purgeExpired(businessId);
    expect(await db.business.findUnique({ where })).toBeNull();
    expect(await db.user.count({ where: { businessId } })).toBe(0);
    expect(await db.purgeNotice.count({ where: { code: businessCode } })).toBe(1);
  } finally {
    await db.purgeNotice.deleteMany({ where: { code: businessCode } });
    await cleanupTenant(businessId);
  }
});
