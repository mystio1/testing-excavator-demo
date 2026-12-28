/** What a customer still owes on bills they were actually sent. */
export type UnpaidBills = {
  amount: number;
  /** Bill numbers, oldest first. At most MAX_REMINDER_BILLS; `count` is how many there are. */
  billNumbers: string[];
  count: number;
};

export const MAX_REMINDER_BILLS = 5;

/** The WhatsApp text. It only ever asks for money on issued bills, and says which ones. */
export function paymentReminderMessage(name: string, unpaid: UnpaidBills): string {
  if (unpaid.amount <= 0.01) return `Hi ${name}!`;
  const more = unpaid.count - unpaid.billNumbers.length;
  const bills = unpaid.billNumbers.join(", ") + (more > 0 ? ` and ${more} more` : "");
  return `Hi ${name}, this is a reminder that you have a pending payment of ₹${unpaid.amount.toLocaleString("en-IN")} for ${unpaid.count === 1 ? "bill" : "bills"} ${bills}. Thank you!`;
}
