import { describe, expect, it } from "vitest";
import { estimate, type BackendEstimate, type BackendId, type PricingInputs } from "./model";
import { SCENARIOS, type ScenarioId } from "./scenarios";

const BACKENDS: BackendId[] = [
  "s3-cloudfront",
  "r2",
  "cloudflare",
  "mux-basic",
  "mux-plus",
  "bunny-standard",
  "bunny-volume",
  "mediaconvert",
];

const SCENARIO_IDS: ScenarioId[] = [
  "solo-creator",
  "growing-school",
  "large-academy",
  "multi-tenant-platform",
];

function inputsOf(id: ScenarioId): PricingInputs {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  return scenario.inputs;
}

function byId(inputs: PricingInputs): Record<BackendId, BackendEstimate> {
  return Object.fromEntries(estimate(inputs).map((entry) => [entry.id, entry])) as Record<
    BackendId,
    BackendEstimate
  >;
}

function totals(inputs: PricingInputs): (number | null)[] {
  const rows = byId(inputs);
  return BACKENDS.map((id) => rows[id].total);
}

describe("estimate", () => {
  it("returns the eight backends in a fixed order", () => {
    for (const id of SCENARIO_IDS) {
      expect(estimate(inputsOf(id)).map((entry) => entry.id)).toEqual(BACKENDS);
    }
  });

  it("reproduces every total of the summary table", () => {
    const expected: Record<ScenarioId, number[]> = {
      "solo-creator": [0.55, 0.26, 11.0, 0.0, 0.0, 2.36, 1.45, 2.75],
      "growing-school": [1067.38, 5.37, 250.0, 47.5, 55.31, 75.09, 40.92, 518.95],
      "large-academy": [20213.77, 39.78, 3780.0, 2578.0, 2615.5, 2782.35, 595.35, 10619.68],
      "multi-tenant-platform": [
        37424.42, 333.54, 13500.0, 9696.6, 10001.29, 4050.0, 2227.5, 24236.88,
      ],
    };
    for (const id of SCENARIO_IDS) {
      expect(totals(inputsOf(id)), id).toEqual(expected[id]);
    }
  });

  it("reproduces every breakdown line", () => {
    const expected: Record<ScenarioId, Record<BackendId, number[]>> = {
      "solo-creator": {
        "s3-cloudfront": [0.55, 0, 0, 0, 0],
        r2: [0.26, 0, 0, 0, 0],
        cloudflare: [5, 0, 6, 0, 0],
        "mux-basic": [1.2, 0, 0, 0, -1.2],
        "mux-plus": [1.2, 1.25, 0, 0, -2.45],
        "bunny-standard": [0.54, 0, 1.82, 0, 0],
        "bunny-volume": [0.54, 0, 0.91, 0, 0],
        mediaconvert: [1.24, 1.5, 0, 0.01, 0],
      },
      "growing-school": {
        "s3-cloudfront": [6.9, 0, 1060.46, 0.02, 0],
        r2: [5.37, 0, 0, 0, 0],
        cloudflare: [25, 0, 225, 0, 0],
        "mux-basic": [15, 0, 112.5, 0, -80],
        "mux-plus": [15, 7.81, 112.5, 0, -80],
        "bunny-standard": [6.75, 0, 68.34, 0, 0],
        "bunny-volume": [6.75, 0, 34.17, 0, 0],
        mediaconvert: [15.53, 9.38, 493.88, 0.17, 0],
      },
      "large-academy": {
        "s3-cloudfront": [49.68, 0, 20163.9, 0.19, 0],
        r2: [39.78, 0, 0, 0, 0],
        cloudflare: [180, 0, 3600, 0, 0],
        "mux-basic": [108, 0, 2970, 0, -500],
        "mux-plus": [108, 37.5, 2970, 0, -500],
        "bunny-standard": [48.6, 0, 2733.75, 0, 0],
        "bunny-volume": [48.6, 0, 546.75, 0, 0],
        mediaconvert: [111.78, 45, 10421.45, 41.45, 0],
      },
      "multi-tenant-platform": {
        "s3-cloudfront": [414, 0, 37007.36, 3.06, 0],
        r2: [332.82, 0, 0, 0.72, 0],
        cloudflare: [1500, 0, 12000, 0, 0],
        "mux-basic": [865, 0, 9331.6, 0, -500],
        "mux-plus": [865, 304.69, 9331.6, 0, -500],
        "bunny-standard": [405, 0, 3645, 0, 0],
        "bunny-volume": [405, 0, 1822.5, 0, 0],
        mediaconvert: [931.5, 375, 22787.36, 143.02, 0],
      },
    };
    for (const id of SCENARIO_IDS) {
      const rows = byId(inputsOf(id));
      for (const backend of BACKENDS) {
        const { storage, encoding, delivery, requests, plan } = rows[backend].breakdown;
        expect([storage, encoding, delivery, requests, plan], `${id} ${backend}`).toEqual(
          expected[id][backend],
        );
      }
    }
  });

  it("names the plan each Mux total assumes", () => {
    const expected: Record<ScenarioId, string> = {
      "solo-creator": "Pay as you go",
      "growing-school": "Launch",
      "large-academy": "Scale",
      "multi-tenant-platform": "Scale",
    };
    for (const id of SCENARIO_IDS) {
      const rows = byId(inputsOf(id));
      expect(rows["mux-basic"].plan).toBe(expected[id]);
      expect(rows["mux-plus"].plan).toBe(expected[id]);
    }
  });

  it("the large academy with every viewer in North America and Europe", () => {
    expect(
      totals({
        ...inputsOf("large-academy"),
        viewers: { northAmericaEurope: 100, southeastAsia: 0, southAmerica: 0 },
      }),
    ).toEqual([15073.23, 39.78, 3780.0, 2578.0, 2615.5, 1142.1, 595.35, 8815.83]);
  });

  it("CloudFront flat-rate plans", () => {
    const expected: Record<
      ScenarioId,
      { file: [string | null, number | null]; mediaconvert: [string | null, number | null] }
    > = {
      "solo-creator": { file: ["Pro", 15.0], mediaconvert: ["Pro", 16.6] },
      "growing-school": { file: ["Pro", 20.77], mediaconvert: ["Pro", 38.89] },
      "large-academy": {
        file: ["Premium 350 TB", 6000.19],
        mediaconvert: ["Premium 125 TB", 2296.67],
      },
      "multi-tenant-platform": {
        file: [null, null],
        mediaconvert: ["Premium 600 TB", 11195.42],
      },
    };
    for (const id of SCENARIO_IDS) {
      const rows = byId({ ...inputsOf(id), cloudFrontBilling: "flat-rate" });
      const file = rows["s3-cloudfront"];
      const mediaconvert = rows.mediaconvert;
      expect([file.plan, file.total], id).toEqual(expected[id].file);
      expect([mediaconvert.plan, mediaconvert.total], id).toEqual(expected[id].mediaconvert);
    }
  });

  it("reports traffic above the largest published plan as having no published price", () => {
    const row = byId({
      ...inputsOf("multi-tenant-platform"),
      cloudFrontBilling: "flat-rate",
    })["s3-cloudfront"];
    expect(row.total).toBeNull();
    expect(row.perStudent).toBeNull();
    expect(row.perThousandMinutesDelivered).toBeNull();
    expect(row.note).toContain("600 TB");
    expect(row.note).toContain("no published price");
  });

  it("reports Bunny Volume traffic above the last published tier as having no published price", () => {
    const row = byId({
      ...inputsOf("multi-tenant-platform"),
      minutesPerStudent: 400,
    })["bunny-volume"];
    expect(row.total).toBeNull();
    expect(row.note).toContain("2,000 TB");
    expect(row.note).toContain("no published price");
  });

  it("an upload at 4 Mbps", () => {
    const expected: Record<ScenarioId, number[]> = {
      "solo-creator": [0.28, 0.04],
      "growing-school": [490.17, 2.59],
      "large-academy": [10320.91, 19.8],
      "multi-tenant-platform": [22817.23, 167.04],
    };
    for (const id of SCENARIO_IDS) {
      const rows = byId({ ...inputsOf(id), uploadMbps: 4 });
      expect([rows["s3-cloudfront"].total, rows.r2.total], id).toEqual(expected[id]);
    }
  });

  it("counts upload parts at the reader's bitrate for both AWS setups", () => {
    const writesOf = (id: BackendId, uploadMbps: number) =>
      byId({ ...inputsOf("growing-school"), uploadMbps })[id].steps.find(
        (step) => step.label === "S3 requests",
      )?.formula;
    expect(writesOf("s3-cloudfront", 8)).toContain("+ 1,875 writes ÷");
    expect(writesOf("s3-cloudfront", 4)).toContain("+ 938 writes ÷");
    expect(writesOf("mediaconvert", 8)).toContain("+ 9,375 writes ÷");
    expect(writesOf("mediaconvert", 4)).toContain("+ 8,438 writes ÷");
    const atHundred = byId({ ...inputsOf("multi-tenant-platform"), uploadMbps: 100 });
    expect(atHundred["s3-cloudfront"].total).toBe(258941.69);
  });

  it("applies CloudFront's published tier above 5 PB a month in every region", () => {
    const deliveryIn = (viewers: PricingInputs["viewers"]) =>
      byId({
        ...inputsOf("growing-school"),
        students: 500_000,
        minutesPerStudent: 200,
        viewers,
      })["s3-cloudfront"].breakdown.delivery;
    expect(deliveryIn({ northAmericaEurope: 0, southeastAsia: 100, southAmerica: 0 })).toBe(
      429140.48,
    );
    expect(deliveryIn({ northAmericaEurope: 0, southeastAsia: 0, southAmerica: 100 })).toBe(
      315397.12,
    );
  });

  it("charges R2 writes above the free million and none in the four scenarios", () => {
    const large = byId({
      ...inputsOf("growing-school"),
      videos: 600_000,
      averageMinutes: 10,
      newMinutesPerMonth: 300_000,
    }).r2;
    expect(large.steps.find((step) => step.label === "Writes")).toEqual({
      label: "Writes",
      formula: "(2,250,000 − 1,000,000 free) ÷ 1,000,000, rounded up, × $4.50",
      amount: 9,
    });
    expect(large.total).toBe(6668.82);
    for (const id of SCENARIO_IDS) {
      const writes = byId(inputsOf(id)).r2.steps.find((step) => step.label === "Writes");
      expect(writes?.amount, id).toBe(0);
      expect(writes?.formula, id).toContain("inside the free 1,000,000");
    }
  });

  it("rounds the cost per student once", () => {
    const row = byId({
      ...inputsOf("growing-school"),
      videos: 100,
      averageMinutes: 10,
      students: 1_120,
      minutesPerStudent: 0,
    }).cloudflare;
    expect(row.total).toBe(5);
    expect(row.perStudent).toBe(0.004);
  });

  it("cost per 1,000 minutes delivered", () => {
    const expected: Record<ScenarioId, number[]> = {
      "solo-creator": [0.092, 0.043, 1.833, 0.0, 0.0, 0.394, 0.242, 0.459],
      "growing-school": [4.744, 0.024, 1.111, 0.211, 0.246, 0.334, 0.182, 2.306],
      "large-academy": [5.615, 0.011, 1.05, 0.716, 0.727, 0.773, 0.165, 2.95],
      "multi-tenant-platform": [3.119, 0.028, 1.125, 0.808, 0.833, 0.338, 0.186, 2.02],
    };
    for (const id of SCENARIO_IDS) {
      const rows = byId(inputsOf(id));
      expect(
        BACKENDS.map((backend) => rows[backend].perThousandMinutesDelivered),
        id,
      ).toEqual(expected[id]);
    }
  });

  it("a library of zero videos and zero students costs each host its minimum and never a negative or NaN amount", () => {
    const empty: PricingInputs = {
      ...inputsOf("growing-school"),
      videos: 0,
      students: 0,
      newMinutesPerMonth: 0,
    };
    expect(totals(empty)).toEqual([0, 0, 0, 0, 0, 1, 1, 0]);
    expect(totals({ ...empty, cloudFrontBilling: "flat-rate" })).toEqual([0, 0, 0, 0, 0, 1, 1, 15]);
    for (const row of estimate(empty)) {
      expect(row.perStudent).toBeNull();
      expect(row.perThousandMinutesDelivered).toBeNull();
      for (const amount of [
        ...Object.values(row.breakdown),
        ...row.steps.map((step) => step.amount),
      ]) {
        expect(amount).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("the steps of every host add up to its total", () => {
    for (const id of SCENARIO_IDS) {
      for (const cloudFrontBilling of ["pay-as-you-go", "flat-rate"] as const) {
        for (const row of estimate({ ...inputsOf(id), cloudFrontBilling })) {
          if (row.total === null) {
            continue;
          }
          const sum = row.steps.reduce((acc, step) => acc + step.amount, 0);
          expect(Math.abs(sum - row.total), `${id} ${row.id}`).toBeLessThan(0.03);
        }
      }
    }
  });

  it("writes the arithmetic with the reader's numbers", () => {
    const rows = byId(inputsOf("growing-school"));
    expect(rows["s3-cloudfront"].steps[0]).toEqual({
      label: "Storage",
      formula: "5,000 min × 0.06 GB = 300 GB × $0.023",
      amount: 6.9,
    });
    expect(rows["s3-cloudfront"].steps[1]).toEqual({
      label: "Delivery, North America and Europe",
      formula:
        "225,000 min × 0.06 GB = 13,500 GB, half to each region. 2 × (6,750 GB − 512 GB free) × $0.085",
      amount: 1060.46,
    });
  });

  it("viewer shares that do not add up to 100 are rejected", () => {
    const inputs = inputsOf("growing-school");
    expect(() =>
      estimate({
        ...inputs,
        viewers: { northAmericaEurope: 60, southeastAsia: 20, southAmerica: 10 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      estimate({
        ...inputs,
        viewers: { northAmericaEurope: 120, southeastAsia: -20, southAmerica: 0 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      estimate({
        ...inputs,
        viewers: { northAmericaEurope: 33.4, southeastAsia: 33.3, southAmerica: 33.3 },
      }),
    ).not.toThrow();
  });

  it("negative and non-finite inputs are rejected", () => {
    const inputs = inputsOf("growing-school");
    expect(() => estimate({ ...inputs, videos: -1 })).toThrow(RangeError);
    expect(() => estimate({ ...inputs, students: Number.NaN })).toThrow(RangeError);
    expect(() => estimate({ ...inputs, uploadMbps: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });
});
