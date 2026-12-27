/** Bills that count: drafts are not money yet, cancelled bills no longer are. Every total, report
 * and reminder reads bills through this. */
export const LIVE_BILL = { lifecycle: "ISSUED" } as const;
