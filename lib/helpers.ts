import { Currencies } from "./currencies";

export function GetFormatterForCurrency(currency: string) {
  const locale = Currencies.find((c) => c.value === currency)?.locale;

  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  return { format: (amount: number | `${number}`) => formatter.format(amount), locale: formatter.resolvedOptions().locale };
}
