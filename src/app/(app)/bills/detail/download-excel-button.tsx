"use client";

import { FileSpreadsheet } from "lucide-react";
import { useExcelDownload } from "@/lib/native/use-excel-download";
import { Button } from "@/components/ui/button";

export function DownloadExcelButton({ billId, className }: { billId: string; className: string }) {
  const { href, isNative, pending, downloadNative } = useExcelDownload(`/api/bills/${billId}/export`, `bill-${billId}.xlsx`);

  if (isNative) {
    return (
      <Button
        type="button"
        onClick={downloadNative}
        disabled={pending}
        variant="outline"
        className={className}
      >
        <FileSpreadsheet aria-hidden />
        Excel
      </Button>
    );
  }

  return (
    <Button
      render={<a href={href} download />}
      nativeButton={false}
      variant="outline"
      className={className}
    >
      <FileSpreadsheet aria-hidden />
      Excel
    </Button>
  );
}
