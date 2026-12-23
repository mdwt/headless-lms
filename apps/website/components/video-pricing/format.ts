const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const fineDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function formatMoney(amount: number): string {
  return dollars.format(amount).replace("-", "−");
}

export function formatRate(amount: number | null): string {
  if (amount === null) {
    return "–";
  }
  return amount > 0 && amount < 0.0005 ? "<$0.001" : fineDollars.format(amount);
}

export function formatTick(amount: number): string {
  return `$${compact.format(amount)}`;
}

export function formatNumber(value: number): string {
  return plain.format(value);
}

export function formatHours(minutes: number): string {
  const hours = minutes / 60;
  const rounded = hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours);
  return `${plain.format(rounded)} ${rounded === 1 ? "hour" : "hours"}`;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(iso),
  );
}
