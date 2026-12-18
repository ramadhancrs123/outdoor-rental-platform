import { describe, expect, it } from "vitest";
import { getSafeCashTransferLimit, semanticFinanceLabel } from "@/features/keuangan/utils";

describe("operational cash transfer policy", () => {
  it("limits a transfer by both source-account balance and business reserve", () => {
    expect(getSafeCashTransferLimit(1_500_000, 2_000_000, 1_000_000)).toBe(1_000_000);
    expect(getSafeCashTransferLimit(400_000, 2_000_000, 500_000)).toBe(400_000);
  });

  it("does not permit a transfer when operational cash is at or below reserve", () => {
    expect(getSafeCashTransferLimit(1_000_000, 1_000_000, 1_000_000)).toBe(0);
    expect(getSafeCashTransferLimit(2_000_000, 800_000, 1_000_000)).toBe(0);
  });

  it("fails closed for invalid amounts and negative balances", () => {
    expect(getSafeCashTransferLimit(Number.NaN, 2_000_000, 500_000)).toBe(0);
    expect(getSafeCashTransferLimit(500_000, Number.POSITIVE_INFINITY, 0)).toBe(0);
    expect(getSafeCashTransferLimit(-10, 2_000_000, 500_000)).toBe(0);
  });

  it("keeps personal cash transfers distinct from business income and expense labels", () => {
    expect(semanticFinanceLabel("stakeholder_cash_segregation")).toBe("Transfer Pribadi Pengelola");
    expect(semanticFinanceLabel("transfer")).toBe("Transfer Akun");
  });
});
