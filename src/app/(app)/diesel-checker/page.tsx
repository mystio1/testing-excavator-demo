import { MachinePerformanceList } from "@/components/machine-performance-list";
import { PageHeader } from "@/components/page-header";
import { DieselCheckerForm } from "./diesel-checker-form";

export default function DieselCheckerPage() {
  return (
    <div>
      <PageHeader title="Diesel Average Checker" />
      <div className="px-4 pb-6 md:px-8">
        <MachinePerformanceList diesel />
        <p className="my-4 text-sm text-muted-foreground">Average / Day uses days with entries. Exact Avg requires opening and closing tank readings.</p>
        <DieselCheckerForm />
      </div>
    </div>
  );
}
