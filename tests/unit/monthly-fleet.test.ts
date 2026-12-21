import { expect, it } from "vitest";
import { earned } from "@/lib/monthly";
import { fuelSummary } from "@/lib/services/siteAnalysis";
import { createExpenseSchema } from "@/lib/validation/expense";

it("daily shares sum to a full rate, including leap February", () => {
  const hire = { start: new Date("2024-02-01"), end: null, rate: 10000.01 };
  let paise = 0;
  for (let d = 1; d <= 29; d++) {
    const date = new Date(Date.UTC(2024, 1, d));
    paise += Math.round(100 * earned(hire, date, date, "2024-03-01"));
  }
  expect(paise).toBe(1000001);
});

it("accrues only inside the hire and through today across calendar months", () => {
  const hire = { start: new Date("2026-01-31"), end: new Date("2026-02-02"), rate: 86800 };
  const from = new Date("2026-01-01"), to = new Date("2026-03-01");
  expect(earned(hire, from, to, "2026-02-01")).toBe(5900);
  expect(earned(hire, from, to, "2026-02-10")).toBe(9000);
  expect(earned(hire, from, to, "2026-01-30")).toBe(0);
});

it("distinguishes tank consumption from litres filled", () => {
  const row = { hours: 10, litres: 100, days: 2, closing: 40 };
  expect(fuelSummary(row)).toMatchObject({ daily: 50, exact: null, litresPerHour: 10, hoursPerLitre: 0.1 });
  expect(fuelSummary({ ...row, opening: 20 }).exact).toBe(8);
  expect(fuelSummary().litresPerHour).toBeNull();
});

it("keeps diesel out of new expenses", () => {
  const expense = { excavatorId: "m", date: "2026-01-01", amount: 500 };
  expect(createExpenseSchema.safeParse({ ...expense, type: "DIESEL" }).success).toBe(false);
  expect(createExpenseSchema.safeParse({ ...expense, type: "TRANSPORT" }).success).toBe(true);
});
