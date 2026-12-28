"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import {
  Banknote,
  Clock,
  Hourglass,
  IndianRupee,
  LineChart,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import type {
  getDashboardSummary,
  getMachineHoursDetail,
  getMonthlyHoursTrend,
  getMonthlyRevenueTrend,
  getPaymentCollectionStatus,
  getProfitOverview,
  getRecentActivity,
  getTopCustomersByRevenue,
} from "@/lib/services/dashboard";
import type { Plain } from "@/lib/plain";
import { swrFetcher } from "@/lib/api-client";
import { formatCurrency, formatCurrencyCompact } from "@/lib/utils/currency";
import { SummaryCard } from "@/components/dashboard/summary-card";
import { MissingRateAlert, type MissingRateSites } from "@/components/missing-rate-alert";
import { AlertBanner } from "@/components/dashboard/alert-banner";
import { MonthlyBarChart } from "@/components/dashboard/monthly-bar-chart";
import { HoursDetailButton } from "@/components/dashboard/hours-detail-button";
import { CollectionDetailButton, PendingDetailButton, RevenueDetailButton, TotalDetailButton } from "@/components/dashboard/total-detail-button";
import { ProfitOverview } from "@/components/dashboard/profit-overview";
import { ProfitDetailButton } from "@/components/dashboard/profit-detail-button";
import { CollectionSummary } from "@/components/dashboard/collection-summary";
import { TopCustomers } from "@/components/dashboard/top-customers";
import { RecentActivityCard } from "@/components/dashboard/recent-activity-card";
import { SectionTitle } from "@/components/dashboard/section-title";
import { usePageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DateRangeFilter, formatDayRange, thisMonth, type DayRange } from "@/components/dashboard/date-range-filter";
import { todayLocal } from "@/lib/utils/dates";
import { dashboardQuerySchema } from "@/lib/validation/dashboard";
import Loading from "../loading";

type Summary = Plain<Awaited<ReturnType<typeof getDashboardSummary>>>;
type DashboardData = {
  range?: { from: string; to: string } | null;
  cards: Summary["cards"];
  missingRateSites?: MissingRateSites;
  alerts: Summary["alerts"];
  ownerName: Summary["ownerName"];
  hoursTrend: Plain<Awaited<ReturnType<typeof getMonthlyHoursTrend>>>;
  revenueTrend: Plain<Awaited<ReturnType<typeof getMonthlyRevenueTrend>>>;
  activity: Plain<Awaited<ReturnType<typeof getRecentActivity>>>;
  machineHours: Plain<Awaited<ReturnType<typeof getMachineHoursDetail>>>;
  paymentCollection: Plain<Awaited<ReturnType<typeof getPaymentCollectionStatus>>>;
  profit: Plain<Awaited<ReturnType<typeof getProfitOverview>>>;
  topCustomers: Plain<Awaited<ReturnType<typeof getTopCustomersByRevenue>>>;
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  // No dedupingInterval override — the server computes this fresh on every
  // call (no server-side cache), so there's no reason to hold onto a client
  // copy longer than SWR's own short default dedup window.
  // The date filter lives in the URL (?from=&to=), so a refresh or a shared link keeps it.
  // No dates = this month, the dashboard's long-standing default.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const today = todayLocal();
  // Dates the server would refuse (a mistyped or cut link) also mean this month.
  const asked = dashboardQuerySchema.safeParse({ from: searchParams.get("from") ?? undefined, to: searchParams.get("to") ?? undefined }).data;
  const range: DayRange = asked?.from && asked.to ? { from: asked.from, to: asked.to } : thisMonth(today);
  const isThisMonth = range.from === thisMonth(today).from && range.to === thisMonth(today).to;
  const periodLabel = isThisMonth ? "this month" : formatDayRange(range, today);
  const chartLabel = isThisMonth ? "This Month" : periodLabel;
  const setRange = (r: DayRange) => {
    const q = new URLSearchParams(searchParams.toString());
    q.set("from", r.from);
    q.set("to", r.to);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  // keepPreviousData: changing the dates swaps the figures in place instead of
  // blanking the whole screen to a spinner.
  const { data, error } = useSWR<DashboardData>(`/api/dashboard?from=${range.from}&to=${range.to}`, swrFetcher, {
    keepPreviousData: true,
    refreshInterval: 60_000,
    revalidateOnFocus: true,
  });
  usePageTitle("Dashboard");

  if (!data) return <Loading />;

  const { cards, alerts, ownerName, hoursTrend, revenueTrend, activity, machineHours, paymentCollection, profit, topCustomers } =
    data;
  // While new dates load, the figures on screen are still the previous range's (keepPreviousData).
  // Say so and dim them, rather than showing old numbers under the new dates' label.
  const stale = data.range?.from !== range.from || data.range?.to !== range.to;
  const dim = stale ? "pointer-events-none opacity-45 transition-opacity" : "transition-opacity";
  const notBilled = cards.totalAmountDetail.unbilled + cards.totalAmountDetail.rental;
  const firstName = ownerName.split(" ")[0];

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      {/* Greeting + date filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="animate-fade-in-up">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
          {/* Only the words carry the gradient: transparent text would turn the emoji into a flat shape. */}
          <span className="bg-gradient-to-r from-primary-text to-[#c2710a] bg-clip-text text-transparent dark:from-primary dark:to-golden">
            {greeting()}, {firstName}
          </span>
          {/* A no-break space, so the wave never drops to a line of its own. */}
          {"\u00a0"}
          <span aria-hidden="true">👋</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">
          Here&rsquo;s what&rsquo;s happening with your excavator business today.
        </p>
      </div>
        <div className="flex flex-col gap-1 sm:items-end">
          <DateRangeFilter value={range} today={today} onChange={setRange} />
          {stale && error ? (
            <p role="alert" className="text-xs font-semibold text-destructive">
              Could not load these dates. Check your internet and try again.
            </p>
          ) : stale ? (
            <p role="status" className="flex items-center gap-1.5 text-xs font-semibold text-primary-text">
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
              Updating figures…
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">All-time pending: {formatCurrency(cards.pendingAmount)}</p>
          )}
        </div>
      </div>

      <MissingRateAlert sites={data.missingRateSites} />
      <AlertBanner alerts={alerts} />

      {/* Critical KPIs */}
      <div data-agent-id="dashboard-cards" className={`grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 ${dim}`} aria-busy={stale}>
        <Link href="/customers" className="block">
          <SummaryCard icon={Users} label="Total Customers" value={cards.totalCustomers} accent="default" />
        </Link>
        <SummaryCard
          icon={IndianRupee}
          label={isThisMonth ? "Monthly Revenue" : "Revenue"}
          value={formatCurrencyCompact(cards.revenueThisMonth)}
          exactValue={formatCurrency(cards.revenueThisMonth)}
          trendPct={cards.revenueTrendPct}
          action={
            cards.revenueDetail && (
              <RevenueDetailButton
                name={isThisMonth ? "Monthly Revenue" : "Revenue"}
                detail={cards.revenueDetail}
                periodLabel={periodLabel}
              />
            )
          }
          accent="success"
        />
        <SummaryCard
          icon={Banknote}
          label="Amount Received"
          value={formatCurrencyCompact(cards.amountReceivedInRange ?? cards.amountReceived)}
          exactValue={formatCurrency(cards.amountReceivedInRange ?? cards.amountReceived)}
          accent="info"
        />
        {/* Total Amount counts invoiced bills PLUS approved work that has not
            been billed yet (valued at the site rates), as Site Analysis does.
            Both are for the chosen dates; all-time pending is under the filter. */}
        <SummaryCard
          icon={Wallet}
          label="Total Amount"
          value={formatCurrencyCompact(cards.totalAmountInRange ?? cards.totalRevenueAllTime)}
          exactValue={formatCurrency(cards.totalAmountInRange ?? cards.totalRevenueAllTime)}
          action={
            cards.totalAmountDetail && (
              <TotalDetailButton
                detail={cards.totalAmountDetail}
                total={cards.totalAmountInRange}
                pending={cards.pendingAmountInRange}
                periodLabel={periodLabel}
              />
            )
          }
          accent="premium"
        />
        {/* Not a link itself: a button cannot sit inside one. Its Detail links to Site Analysis. */}
        <SummaryCard
          icon={Hourglass}
          label="Pending Amount"
          value={formatCurrencyCompact(cards.pendingAmountInRange ?? cards.pendingAmount)}
          exactValue={formatCurrency(cards.pendingAmountInRange ?? cards.pendingAmount)}
          action={
            cards.totalAmountDetail && (
              <PendingDetailButton
                detail={cards.totalAmountDetail}
                pending={cards.pendingAmountInRange}
                customers={[...paymentCollection.partialCustomers, ...paymentCollection.overdueCustomers]}
                periodLabel={periodLabel}
              />
            )
          }
          accent="danger"
        />
        <SummaryCard
          icon={Clock}
          label={isThisMonth ? "Hours This Month" : "Hours Worked"}
          value={cards.hoursThisMonth}
          trendPct={cards.hoursTrendPct}
          action={<HoursDetailButton machines={machineHours} periodLabel={isThisMonth ? undefined : periodLabel} />}
          accent="info"
        />
      </div>

      {/* Profit Overview + Payment Collection */}
      <div className={`grid grid-cols-1 gap-3.5 lg:grid-cols-2 ${dim}`} aria-busy={stale}>
        <Card className="animate-fade-in-up">
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <SectionTitle icon={LineChart} tone="premium">
              Business Profit Overview
            </SectionTitle>
            <ProfitDetailButton profit={profit} periodLabel={periodLabel} />
          </CardHeader>
          <CardContent>
            <ProfitOverview {...profit} periodLabel={periodLabel} />
          </CardContent>
        </Card>
        <Card className="animate-fade-in-up">
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <SectionTitle icon={Wallet} tone="info">
                Collection Summary
              </SectionTitle>
              <p className="mt-1 text-xs text-muted-foreground">Share of the Total Amount, {periodLabel}</p>
            </div>
            <CollectionDetailButton
              customers={[
                ...paymentCollection.paidCustomers,
                ...paymentCollection.partialCustomers,
                ...paymentCollection.overdueCustomers,
              ]}
              received={paymentCollection.totalReceived}
              remaining={paymentCollection.totalPending}
              unbilled={notBilled}
              periodLabel={periodLabel}
            />
          </CardHeader>
          <CardContent>
            <CollectionSummary
              collected={paymentCollection.totalReceived}
              unpaid={paymentCollection.totalPending}
              unbilled={notBilled}
            />
          </CardContent>
        </Card>
      </div>

      {/* Trend charts */}
      <div className={`grid grid-cols-1 gap-3.5 md:grid-cols-2 ${dim}`} aria-busy={stale}>
        <Card className="animate-fade-in-up">
          <CardHeader>
            <SectionTitle icon={IndianRupee} tone="success">
              Revenue — {chartLabel}
            </SectionTitle>
          </CardHeader>
          <CardContent>
            <MonthlyBarChart data={revenueTrend} dataKey="revenue" seriesLabel="Revenue" valueKind="currency" />
          </CardContent>
        </Card>
        <Card className="animate-fade-in-up">
          <CardHeader>
            <SectionTitle icon={Clock} tone="info">
              Working Hours — {chartLabel}
            </SectionTitle>
          </CardHeader>
          <CardContent>
            <MonthlyBarChart data={hoursTrend} dataKey="hours" seriesLabel="Hours" valueKind="hours" />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <div className={`grid ${dim}`} aria-busy={stale}>
          <RecentActivityCard events={activity} />
        </div>
        <Card className={`animate-fade-in-up ${dim}`} aria-busy={stale}>
          <CardHeader>
            <SectionTitle icon={Trophy} tone="success">
              Top Customers
            </SectionTitle>
            <p className="mt-1 text-xs text-muted-foreground">Bills and work not billed yet, {periodLabel}</p>
          </CardHeader>
          <CardContent>
            {topCustomers.length > 0 ? (
              <TopCustomers customers={topCustomers} />
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">No work or bills in these dates.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
