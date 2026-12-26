import { Currencies } from "./currencies";

export function GetFormatterForCurrency(currency: string) {
  const locale = Currencies.find((c) => c.value === currency)?.locale;

  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  return { format: (amount: number | `${number}`) => formatter.format(amount), locale: formatter.resolvedOptions().locale };
}

export function statementAmountFormatter(currency: string) {
  const { locale } = GetFormatterForCurrency(currency);
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
  return (amount: `${number}`) => {
    const [whole, fraction] = amount.split(".");
    // Format the integer separately so large totals keep every cent across browsers.
    const integer = whole === "-0" ? -0 : BigInt(whole);
    return formatter.formatToParts(integer).map((part) => part.type === "fraction" ? fraction : part.value).join("");
  };
}
