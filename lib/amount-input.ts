export const maxAmountCents = 10_000_000;

// A blank field clears the amount. Undefined means invalid, not zero.
export function parseAmountInput(input: string): number | null | undefined {
  const text = input.trim();
  if (!text) return null;
  const match = /^(?:(\d{1,6})(?:[.,](\d{0,2}))?|[.,](\d{1,2}))$/.exec(text);
  if (!match) return undefined;
  const cents = Number(match[1] ?? "0") * 100 + Number((match[2] ?? match[3] ?? "").padEnd(2, "0"));
  return cents <= maxAmountCents ? cents : undefined;
}
