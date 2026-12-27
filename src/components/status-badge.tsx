import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STATUS_CONFIG = {
  WORKING: { label: "Working", dot: "🟢", className: "bg-working text-working-foreground" },
  IDLE: { label: "Idle", dot: "🟡", className: "bg-idle text-idle-foreground" },
  // Shown in place of Idle while the machine is on an active monthly hire.
  MONTHLY: { label: "Monthly Mode", dot: "🟢", className: "bg-working text-working-foreground" },
  SERVICE: { label: "Under Service", dot: "🟠", className: "bg-service text-service-foreground" },
} as const;

export function StatusBadge({
  status,
  monthlyMode = false,
  className,
}: {
  status: string;
  /** The machine has an active monthly hire: it earns every day, so it is never called Idle. */
  monthlyMode?: boolean;
  className?: string;
}) {
  const known = STATUS_CONFIG[status as keyof typeof STATUS_CONFIG] ?? STATUS_CONFIG.IDLE;
  const config = monthlyMode && known === STATUS_CONFIG.IDLE ? STATUS_CONFIG.MONTHLY : known;
  return (
    <Badge className={cn(config.className, "h-6 px-2.5 text-sm font-semibold", className)}>
      <span aria-hidden>{config.dot}</span>
      {config.label}
    </Badge>
  );
}
