import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesCents, cryptoSettlementMatches, verifiedPaypalCapture } from "./settlement.ts";
import { isHexorCryptoCoin } from "./crypto-coins.ts";

test("exact cents reject rounded, missing and malformed amounts", () => {
  assert.equal(matchesCents("12.3400", 1234), true);
  for (const value of ["12.339", "12.34x", "12.34e0", "", null, "12.341"]) {
    assert.equal(matchesCents(value, 1234), false);
  }
});
test("only the two configured crypto networks are selectable", () => {
  for (const coin of ["usdterc20","usdcbsc"]) assert.equal(isHexorCryptoCoin(coin), true);
  for (const coin of ["usdttrc20","usdtbsc","usdc","usdcsol","eth"]) assert.equal(isHexorCryptoCoin(coin), false);
});
test("crypto exact quote and verified amount, including wrong network and underpay", () => {
  const expected = { amountCents: 1000, currency: "USD", payCurrency: "usdterc20", payAmount: "10.123456" };
  const valid = { priceAmount: "10", priceCurrency: "usd", payCurrency: "usdterc20", actuallyPaid: "10.123456" };
  assert.equal(cryptoSettlementMatches(expected, valid), true);
  for (const override of [{ priceAmount: null }, { priceAmount: "9.99" }, { priceCurrency: "eur" }, { payCurrency: "usdttrc20" }, { payCurrency: null }, { actuallyPaid: "10.123455" }, { actuallyPaid: null }]) {
    assert.equal(cryptoSettlementMatches(expected, { ...valid, ...override }), false);
  }
  assert.equal(cryptoSettlementMatches({ ...expected, payCurrency: "usdcbsc" }, { ...valid, payCurrency: "usdcbsc" }), true);
});
const expected = { externalId: "REMOTE1", orderId: "local", amountCents: 1234, currency: "USD", merchantId: "merchant" };
const valid = { id: "REMOTE1", intent: "CAPTURE", status: "COMPLETED", purchase_units: [{
  reference_id: "local", custom_id: "local", amount: { value: "12.34", currency_code: "USD" },
  payee: { merchant_id: "merchant" },
  payments: { captures: [{ id: "CAPTURE1", status: "COMPLETED", final_capture: true, amount: { value: "12.34", currency_code: "USD" } }] },
}] };
test("PayPal accepts only a completed full capture bound to order and merchant", () => {
  assert.equal(verifiedPaypalCapture(valid, expected), "CAPTURE1");
  for (const change of [
    r => r.status = "APPROVED",
    r => r.id = "WRONG",
    r => r.purchase_units[0].custom_id = "other",
    r => r.purchase_units[0].payee.merchant_id = "wrong",
    r => r.purchase_units[0].payments.captures[0].status = "PENDING",
    r => r.purchase_units[0].payments.captures[0].final_capture = false,
    r => r.purchase_units[0].payments.captures[0].amount.value = "12.33",
    r => r.purchase_units[0].payments.captures[0].amount.currency_code = "EUR",
    r => r.purchase_units[0].payments.captures.push(r.purchase_units[0].payments.captures[0]),
  ]) {
    const modified = structuredClone(valid); change(modified);
    assert.equal(verifiedPaypalCapture(modified, expected), null);
  }
});
