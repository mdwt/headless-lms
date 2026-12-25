import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatHours,
  formatList,
  formatMoney,
  formatNumber,
  formatRate,
  formatTicks,
} from "./format";

describe("formatMoney", () => {
  it("shows cents, groups thousands and uses a minus sign", () => {
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(37_424.42)).toBe("$37,424.42");
    expect(formatMoney(-80)).toBe("−$80.00");
  });
});

describe("formatRate", () => {
  it("shows a tenth of a cent", () => {
    expect(formatRate(0.016, 40.92)).toBe("$0.016");
  });

  it("does not call a rate zero when the total is not", () => {
    expect(formatRate(0, 5.37)).toBe("<$0.001");
    expect(formatRate(0, 0)).toBe("$0.000");
  });

  it("shows a dash where there is no rate", () => {
    expect(formatRate(null, null)).toBe("–");
  });
});

describe("formatTicks", () => {
  it("writes one axis in one style, compact from 10,000", () => {
    expect(formatTicks([200, 400, 1_000])).toEqual(["$200", "$400", "$1,000"]);
    expect(formatTicks([5_000, 10_000, 15_000])).toEqual(["$5K", "$10K", "$15K"]);
  });
});

describe("formatHours", () => {
  it("keeps a decimal under ten hours and one hour singular", () => {
    expect(formatHours(5_000)).toBe("83 hours");
    expect(formatHours(400)).toBe("6.7 hours");
    expect(formatHours(60)).toBe("1 hour");
    expect(formatHours(0)).toBe("0 hours");
  });
});

describe("formatList, formatNumber and formatDate", () => {
  it("write a sentence's words", () => {
    expect(formatList(["Mux basic", "Mux plus"])).toBe("Mux basic and Mux plus");
    expect(formatNumber(1_234.56)).toBe("1,234.6");
    expect(formatDate("2026-12-23")).toBe("December 23, 2026");
  });
});
