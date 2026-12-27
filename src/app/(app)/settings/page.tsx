"use client";

import useSWR from "swr";
import Link from "next/link";
import { Bot, ChevronRight, Palette, Percent } from "lucide-react";
import type { getBusinessSettings, listBankAccounts } from "@/lib/services/settings";
import type { Plain } from "@/lib/plain";
import { swrFetcher } from "@/lib/api-client";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { AppVersionFooter } from "@/components/app-version-footer";
import { SupportContact } from "@/components/support-contact";
import { DieselPriceForm } from "./diesel-price-form";
import { BusinessProfileForm } from "./business-profile-form";
import { BillLetterheadForm } from "./bill-letterhead-form";
import { BankAccountsSection } from "./bank-accounts-section";
import { PaymentQrForm } from "./payment-qr-form";
import { BusinessCodeCard } from "./business-code-card";
import { OperatorLanguageForm } from "./operator-language-form";
import { AppLockSection } from "./app-lock-section";
import { ChangePasswordCard } from "./change-password-card";
import { SignOutEverywhereCard } from "./sign-out-everywhere-card";
import Loading from "../loading";

type SettingsData = {
  business: Plain<Awaited<ReturnType<typeof getBusinessSettings>>>;
  bankAccounts: Plain<Awaited<ReturnType<typeof listBankAccounts>>>;
  hasPin: boolean;
};

export default function SettingsPage() {
  const { data } = useSWR<SettingsData>("/api/settings", swrFetcher);

  if (!data) return <Loading />;
  const { business, bankAccounts, hasPin } = data;

  return (
    <div>
      <PageHeader title="Settings" backHref="/dashboard" />
      <div className="flex flex-col gap-4 px-4 pb-6 md:px-8">
        <ThemeSwitcher />
        {/* Discoverable without having to ask for it: checking up on something
            that acts on your behalf should not require knowing the words. */}
        <Card>
          <CardContent>
            <Link
              href="/settings/assistant"
              className="flex min-h-12 items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2 text-base font-semibold">
                <Bot className="size-5" />
                What the assistant did
              </span>
              <ChevronRight className="size-5 text-muted-foreground" />
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Link href="/settings/bill-themes" className="flex min-h-12 items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-base font-semibold">
                <Palette className="size-5" />
                Bill Themes
              </span>
              <ChevronRight className="size-5 text-muted-foreground" />
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Link href="/settings/taxes" className="flex min-h-12 items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-base font-semibold">
                <Percent className="size-5" />
                GST Tax List
              </span>
              <ChevronRight className="size-5 text-muted-foreground" />
            </Link>
          </CardContent>
        </Card>
        <DieselPriceForm dieselPricePerLitre={business.dieselPricePerLitre ?? null} />
        <BusinessCodeCard code={business.code} />
        <AppLockSection hasPin={hasPin} />
        <ChangePasswordCard />
        <SignOutEverywhereCard />
        <OperatorLanguageForm operatorLanguage={business.operatorLanguage} />
        <BusinessProfileForm business={business} />
        <BillLetterheadForm business={business} />
        <BankAccountsSection accounts={bankAccounts} />
        <PaymentQrForm business={business} />
        <Card>
          <CardContent className="flex flex-col gap-4">
            <h2 className="text-base font-semibold">Help &amp; Support</h2>
            <SupportContact />
          </CardContent>
        </Card>
        <AppVersionFooter />
      </div>
    </div>
  );
}
