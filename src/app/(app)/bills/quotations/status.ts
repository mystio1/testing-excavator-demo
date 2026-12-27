export const QUOTATION_STATUS: Record<string, { label: string; className: string }> = {
  DRAFT: { label: "Draft", className: "bg-amber-100 text-amber-900" },
  SENT: { label: "Sent", className: "bg-secondary text-secondary-foreground" },
  ACCEPTED: { label: "Accepted", className: "bg-emerald-700 text-white" },
  REJECTED: { label: "Rejected", className: "bg-muted text-foreground" },
  CONVERTED: { label: "Made into a bill", className: "bg-emerald-700 text-white" },
};
