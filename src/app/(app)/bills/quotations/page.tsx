"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import useSWR from "swr";
import type { listQuotations } from "@/lib/services/quotations";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import type { Plain } from "@/lib/plain";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { QUOTATION_STATUS } from "./status";
import Loading from "../../loading";

type Row = Plain<Awaited<ReturnType<typeof listQuotations>>["items"][number]>;
type Page = { quotations: Row[]; nextCursor: string | null };
const KEY = "/api/quotations?limit=50";

export default function QuotationsPage() {
  const { data } = useSWR<Page>(KEY, swrFetcher);
  // Later pages belong to the first page they continue; a refresh of that one drops them.
  const [more, setMore] = useState<(Page & { of: Page }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data) return <Loading />;
  const extra = more?.of === data ? more : null;
  const rows = [...data.quotations, ...(extra?.quotations ?? [])];
  const nextCursor = extra ? extra.nextCursor : data.nextCursor;

  async function loadMore() {
    setError(null);
    try {
      const page = await apiFetch<Page>(`${KEY}&cursor=${encodeURIComponent(nextCursor!)}`);
      setMore({ of: data!, quotations: [...(extra?.quotations ?? []), ...page.quotations], nextCursor: page.nextCursor });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load more quotations");
    }
  }

  return (
    <div>
      <PageHeader
        title="Quotations"
        backHref="/bills"
        action={
          <Button size="lg" className="h-11 px-3" nativeButton={false} render={<Link href="/bills/quotations/edit" />}>
            <Plus aria-hidden className="size-5" />
            New Quotation
          </Button>
        }
      />
      <div className="flex flex-col gap-3 px-4 pb-6 md:px-8">
        {rows.length === 0 && (
          <EmptyState icon={FileText} title="No Quotations Yet" description="Quote a price first, then turn it into a bill with one tap." actionLabel="New Quotation" actionHref="/bills/quotations/edit" />
        )}
        {rows.map((q) => {
          const status = QUOTATION_STATUS[q.status];
          return (
            <Link key={q.id} href={`/bills/quotations/detail?id=${q.id}`} className="block rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <Card className="card-hover">
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-lg font-bold break-words">{q.number}</p>
                      <p className="text-sm break-words text-muted-foreground">{q.customer.name}</p>
                    </div>
                    <Badge className={status.className}>{status.label}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">
                      {formatDate(q.date)}
                      {q.validUntil ? `, valid until ${formatDate(q.validUntil)}` : ""}
                    </span>
                    <span className="font-semibold">{formatCurrency(q.totalAmount)}</span>
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
        {nextCursor && (
          <Button type="button" variant="secondary" size="lg" className="h-11" onClick={loadMore}>
            Load more
          </Button>
        )}
        {error && <FormAlert>{error}</FormAlert>}
      </div>
    </div>
  );
}
