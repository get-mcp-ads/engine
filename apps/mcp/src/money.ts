function guard(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) throw new Error(`Amount must be a finite number, received ${amount}.`);
  if (amount <= 0) throw new Error(`Amount must be greater than zero, received ${amount}.`);
  if (amount > 1_000_000) {
    throw new Error(
      `Amount ${amount} ${currency} is above the safety ceiling of 1,000,000. ` +
        "If this is intentional, make the change in the platform's own interface.",
    );
  }
  return amount;
}

export function toMicros(amount: number): number {
  return Math.round(guard(amount, "units") * 1_000_000);
}

export function toMicroCurrency(amount: number): number {
  return Math.round(guard(amount, "units") * 1_000_000);
}

const ZERO_DECIMAL = new Set(["JPY", "KRW", "CLP", "ISK", "VND", "UGX", "PYG", "RWF", "XOF", "XAF", "XPF", "BIF", "DJF", "GNF", "KMF", "MGA", "VUV"]);

export function toMinorUnits(amount: number, currency: string): number {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error(`Expected a three letter currency code, received "${currency}".`);
  const factor = ZERO_DECIMAL.has(code) ? 1 : 100;
  return Math.round(guard(amount, code) * factor);
}

export function toPlainAmount(amount: number): number {
  return Number(guard(amount, "units").toFixed(2));
}
