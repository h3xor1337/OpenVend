/** Exact decimal comparison without floating-point rounding or permissive parseFloat. */
function decimal(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d{1,24}(\.\d{1,18})?$/.test(value)) return null;
  const [whole = "", fraction = ""] = value.split(".");
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, "0"));
}

export function matchesCents(amount: unknown, cents: number): boolean {
  return Number.isSafeInteger(cents) && cents >= 0 && decimal(amount) === BigInt(cents) * 10n ** 16n;
}

export function cryptoSettlementMatches(expected: {
  amountCents: number; currency: string; payCurrency: string; payAmount: string;
}, received: {
  priceAmount?: string | null; priceCurrency?: string | null;
  payCurrency?: string | null; actuallyPaid?: string | null;
}): boolean {
  const quoted = decimal(expected.payAmount);
  const paid = decimal(received.actuallyPaid);
  return matchesCents(received.priceAmount, expected.amountCents) &&
    received.priceCurrency?.toLowerCase() === expected.currency.toLowerCase() &&
    received.payCurrency?.toLowerCase() === expected.payCurrency.toLowerCase() &&
    quoted !== null && quoted > 0n && paid !== null && paid >= quoted;
}

type Amount = { value?: string; currency_code?: string };
export type PaypalOrder = {
  id?: string; status?: string; intent?: string;
  links?: { rel?: string; href?: string }[];
  purchase_units?: {
    reference_id?: string; custom_id?: string; amount?: Amount;
    payee?: { merchant_id?: string };
    payments?: { captures?: { id?: string; status?: string; amount?: Amount; final_capture?: boolean }[] };
  }[];
};

export function paypalOrderMatches(remote: PaypalOrder, expected: {
  externalId: string; orderId: string; amountCents: number; currency: string; merchantId: string;
}): boolean {
  const unit = remote.purchase_units?.[0];
  return remote.id === expected.externalId && remote.intent === "CAPTURE" &&
    remote.purchase_units?.length === 1 && unit?.reference_id === expected.orderId &&
    unit.custom_id === expected.orderId && unit.payee?.merchant_id === expected.merchantId &&
    unit.amount?.currency_code === expected.currency.toUpperCase() &&
    matchesCents(unit.amount.value, expected.amountCents);
}

export function verifiedPaypalCapture(remote: PaypalOrder, expected: Parameters<typeof paypalOrderMatches>[1]): string | null {
  if (!paypalOrderMatches(remote, expected) || remote.status !== "COMPLETED") return null;
  const captures = remote.purchase_units?.[0]?.payments?.captures;
  const capture = captures?.[0];
  return captures?.length === 1 && capture?.id && capture.status === "COMPLETED" &&
    capture.final_capture === true && capture.amount?.currency_code === expected.currency.toUpperCase() &&
    matchesCents(capture.amount.value, expected.amountCents) ? capture.id : null;
}
