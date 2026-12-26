export function formatMoney(amount: number, currency: string): string {
  const formatter = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return formatter.format(amount).replace(/[\u00a0\u202f]/g, " ");
}
