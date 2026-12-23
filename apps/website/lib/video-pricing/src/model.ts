import {
  BUNNY,
  CLOUDFLARE_STREAM,
  CLOUDFRONT,
  GB_PER_TB,
  MEDIACONVERT,
  MUX,
  R2,
  S3,
  type FlatRatePlan,
  type Tier,
} from "./prices";

export interface PricingInputs {
  videos: number;
  averageMinutes: number;
  students: number;
  minutesPerStudent: number;
  newMinutesPerMonth: number;
  viewers: { northAmericaEurope: number; southeastAsia: number; southAmerica: number };
  uploadMbps: number;
  cloudFrontBilling: "pay-as-you-go" | "flat-rate";
}

export type BackendId =
  | "s3-cloudfront"
  | "r2"
  | "cloudflare"
  | "mux-basic"
  | "mux-plus"
  | "bunny-standard"
  | "bunny-volume"
  | "mediaconvert";

export interface BackendEstimate {
  id: BackendId;
  name: string;
  group: "adaptive" | "file";
  docsPath: string;
  total: number | null;
  breakdown: {
    storage: number;
    encoding: number;
    delivery: number;
    requests: number;
    plan: number;
  };
  plan: string | null;
  perStudent: number | null;
  perThousandMinutesDelivered: number | null;
  steps: { label: string; formula: string; amount: number }[];
  note: string | null;
}

export const SIZE_MODEL = {
  renditions: [
    { height: 1080, mbps: 5.3, deliveryPercent: 50, definition: "hd" },
    { height: 720, mbps: 3.1, deliveryPercent: 40, definition: "hd" },
    { height: 480, mbps: 1.6, deliveryPercent: 10, definition: "sd" },
  ],
  segmentsPerMinute: 10,
  uploadPartMb: 8,
  uploadPartsCountedAtMbps: 8,
  originRequestPercent: 10,
} as const;

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

function gcd(a: bigint, b: bigint): bigint {
  let x = a < ZERO ? -a : a;
  let y = b;
  while (y !== ZERO) {
    [x, y] = [y, x % y];
  }
  return x === ZERO ? ONE : x;
}

function powerOfTen(places: number): bigint {
  return BigInt(`1${"0".repeat(places)}`);
}

class Exact {
  private constructor(
    private readonly numerator: bigint,
    private readonly denominator: bigint,
  ) {}

  static of(value: number | Exact): Exact {
    if (value instanceof Exact) {
      return value;
    }
    const [mantissa = "0", exponent = "0"] = String(value).split("e");
    const [whole = "0", fraction = ""] = mantissa.split(".");
    const digits = BigInt(whole + fraction);
    const places = fraction.length - Number(exponent);
    return places >= 0
      ? Exact.ratio(digits, powerOfTen(places))
      : Exact.ratio(digits * powerOfTen(-places), ONE);
  }

  private static ratio(numerator: bigint, denominator: bigint): Exact {
    const divisor = gcd(numerator, denominator);
    return new Exact(numerator / divisor, denominator / divisor);
  }

  plus(value: number | Exact): Exact {
    const other = Exact.of(value);
    return Exact.ratio(
      this.numerator * other.denominator + other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }

  minus(value: number | Exact): Exact {
    const other = Exact.of(value);
    return Exact.ratio(
      this.numerator * other.denominator - other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }

  times(value: number | Exact): Exact {
    const other = Exact.of(value);
    return Exact.ratio(this.numerator * other.numerator, this.denominator * other.denominator);
  }

  over(value: number | Exact): Exact {
    const other = Exact.of(value);
    return other.numerator < ZERO
      ? Exact.ratio(-this.numerator * other.denominator, this.denominator * -other.numerator)
      : Exact.ratio(this.numerator * other.denominator, this.denominator * other.numerator);
  }

  isAbove(value: number | Exact): boolean {
    const other = Exact.of(value);
    return this.numerator * other.denominator > other.numerator * this.denominator;
  }

  equals(value: number | Exact): boolean {
    const other = Exact.of(value);
    return this.numerator === other.numerator && this.denominator === other.denominator;
  }

  roundedUp(): Exact {
    const whole = this.numerator / this.denominator;
    const exact = whole * this.denominator === this.numerator;
    return new Exact(exact || this.numerator < ZERO ? whole : whole + ONE, ONE);
  }

  toPlaces(places: number): number {
    const scale = powerOfTen(places);
    const negative = this.numerator < ZERO;
    const magnitude = (negative ? -this.numerator : this.numerator) * scale;
    const rounded = (magnitude * TWO + this.denominator) / (this.denominator * TWO);
    return Number(negative ? -rounded : rounded) / Number(scale);
  }
}

const exact = Exact.of;

function atLeast(floor: number, value: Exact): Exact {
  return value.isAbove(floor) ? value : exact(floor);
}

function lesser(a: Exact, b: Exact): Exact {
  return a.isAbove(b) ? b : a;
}

function sum(values: Exact[]): Exact {
  return values.reduce((total, value) => total.plus(value), exact(0));
}

function count(value: number | Exact, places = 6): string {
  return exact(value).toPlaces(places).toLocaleString("en-US", { maximumFractionDigits: places });
}

function money(price: number): string {
  const minimumFractionDigits = Number.isInteger(price) ? 0 : 2;
  return `$${price.toLocaleString("en-US", { minimumFractionDigits, maximumFractionDigits: 7 })}`;
}

function sentence(first: string, rest: string): string {
  return `${first}. ${rest}`;
}

interface TierSlice {
  quantity: Exact;
  price: number;
}

function sliceByTier(quantity: Exact, tiers: Tier[]): TierSlice[] {
  const slices: TierSlice[] = [];
  let start = exact(0);
  for (const tier of tiers) {
    const end = tier.upTo === null ? quantity : lesser(quantity, exact(tier.upTo));
    if (!end.isAbove(start)) {
      break;
    }
    slices.push({ quantity: end.minus(start), price: tier.price });
    start = end;
  }
  return slices;
}

function costOf(slices: TierSlice[]): Exact {
  return sum(slices.map((slice) => slice.quantity.times(slice.price)));
}

function tieredFormula(slices: TierSlice[], unit: string, firstPrice: number): string {
  if (slices.length === 0) {
    return `0 ${unit} × ${money(firstPrice)}`;
  }
  return slices
    .map((slice) => `${count(slice.quantity, 3)} ${unit} × ${money(slice.price)}`)
    .join(" + ");
}

interface Priced {
  formula: string;
  cost: Exact;
}

interface Line extends Priced {
  category: keyof BackendEstimate["breakdown"];
  label: string;
}

interface Usage {
  students: Exact;
  storedMinutes: Exact;
  newMinutes: Exact;
  deliveredMinutes: Exact;
  uploadGbPerMinute: Exact;
  renditionsGbPerMinute: Exact;
  streamedGbPerMinute: Exact;
  uploadParts: Exact;
  uploadMbps: number;
  viewers: PricingInputs["viewers"];
}

function gbPerMinute(mbps: number | Exact): Exact {
  return exact(mbps).times(60).over(8).over(1000);
}

function assertUsable(inputs: PricingInputs): void {
  const amounts: Record<string, number> = {
    videos: inputs.videos,
    averageMinutes: inputs.averageMinutes,
    students: inputs.students,
    minutesPerStudent: inputs.minutesPerStudent,
    newMinutesPerMonth: inputs.newMinutesPerMonth,
    uploadMbps: inputs.uploadMbps,
    ...inputs.viewers,
  };
  for (const [name, value] of Object.entries(amounts)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must be a number of zero or more`);
    }
  }
  const { northAmericaEurope, southeastAsia, southAmerica } = inputs.viewers;
  if (!exact(northAmericaEurope).plus(southeastAsia).plus(southAmerica).equals(100)) {
    throw new RangeError("Viewer shares must add up to 100");
  }
}

function usageOf(inputs: PricingInputs): Usage {
  const uploadGbPerMinute = gbPerMinute(inputs.uploadMbps);
  const newMinutes = exact(inputs.newMinutesPerMonth);
  return {
    students: exact(inputs.students),
    storedMinutes: exact(inputs.videos).times(inputs.averageMinutes),
    newMinutes,
    deliveredMinutes: exact(inputs.students).times(inputs.minutesPerStudent),
    uploadGbPerMinute,
    renditionsGbPerMinute: gbPerMinute(sum(SIZE_MODEL.renditions.map(({ mbps }) => exact(mbps)))),
    streamedGbPerMinute: gbPerMinute(
      sum(
        SIZE_MODEL.renditions.map(({ mbps, deliveryPercent }) =>
          exact(mbps).times(deliveryPercent).over(100),
        ),
      ),
    ),
    uploadParts: newMinutes
      .times(gbPerMinute(SIZE_MODEL.uploadPartsCountedAtMbps))
      .times(1000)
      .over(SIZE_MODEL.uploadPartMb)
      .roundedUp(),
    uploadMbps: inputs.uploadMbps,
    viewers: inputs.viewers,
  };
}

function sizeFormula(minutes: Exact, gbEach: Exact): string {
  return `${count(minutes)} min × ${count(gbEach)} GB = ${count(minutes.times(gbEach), 3)} GB`;
}

function pricedSize(
  minutes: Exact,
  gbEach: Exact,
  slices: TierSlice[],
  firstPrice: number,
): string {
  const size = sizeFormula(minutes, gbEach);
  return slices.length > 1
    ? sentence(size, tieredFormula(slices, "GB", firstPrice))
    : `${size} × ${money(slices[0]?.price ?? firstPrice)}`;
}

function insideFree(quantity: Exact, unit: string, free: number): string {
  return `${count(quantity, 3)} ${unit}, inside the free ${count(free)}`;
}

function s3Storage(minutes: Exact, gbEach: Exact, creditGb: number): Priced {
  const gb = minutes.times(gbEach);
  const billable = atLeast(0, gb.minus(creditGb));
  const slices = sliceByTier(billable, S3.storagePerGbMonth);
  const firstPrice = S3.storagePerGbMonth[0].price;
  const size = sizeFormula(minutes, gbEach);
  const credit = `the plan's ${count(creditGb)} GB of storage`;
  const withCredit = billable.isAbove(0)
    ? sentence(`${size}, less ${credit}`, tieredFormula(slices, "GB", firstPrice))
    : `${size}, inside ${credit}`;
  return {
    formula: creditGb > 0 ? withCredit : pricedSize(minutes, gbEach, slices, firstPrice),
    cost: costOf(slices),
  };
}

const CLOUDFRONT_REGIONS = [
  {
    label: "North America and Europe",
    share: "northAmericaEurope",
    parts: ["unitedStates", "europe"],
  },
  { label: "Southeast Asia", share: "southeastAsia", parts: ["southeastAsia"] },
  { label: "South America", share: "southAmerica", parts: ["southAmerica"] },
] as const;

function cloudFrontTransfer(usage: Usage, gbEach: Exact): Line[] {
  const regions = CLOUDFRONT_REGIONS.filter((region) => usage.viewers[region.share] > 0);
  return regions.map((region) => {
    const share = exact(usage.viewers[region.share]);
    const partShare = share.over(100).over(region.parts.length);
    const partGb = usage.deliveredMinutes.times(gbEach).times(partShare);
    const freeGb = lesser(partGb, partShare.times(CLOUDFRONT.freeTransferGb));
    const parts = region.parts.map((part) => {
      const tiers = CLOUDFRONT.transferPerGb[part];
      const slices = sliceByTier(partGb, tiers);
      return {
        slices,
        firstPrice: tiers[0].price,
        cost: costOf(slices).minus(freeGb.times(tiers[0].price)),
      };
    });
    const { slices, firstPrice } = parts[0];
    const free = `${count(freeGb, 3)} GB free`;
    const billed =
      slices.length > 1
        ? `(${tieredFormula(slices, "GB", firstPrice)} − ${free} × ${money(firstPrice)})`
        : `(${count(partGb, 3)} GB − ${free}) × ${money(firstPrice)}`;
    const shareText = share.equals(100) ? "" : `, ${count(share)}% of it here`;
    const split = region.parts.length > 1 ? ", half to each region" : "";
    const times = region.parts.length > 1 ? `${region.parts.length} × ` : "";
    return {
      category: "delivery",
      label: `Delivery, ${region.label}`,
      formula: `${sizeFormula(usage.deliveredMinutes, gbEach)}${shareText}${split}. ${times}${billed}`,
      cost: sum(parts.map((part) => part.cost)),
    };
  });
}

function cloudFrontRequests(usage: Usage, requests: Exact): Line {
  const billable = atLeast(0, requests.minus(CLOUDFRONT.freeRequests));
  const rate = sum(
    CLOUDFRONT_REGIONS.flatMap((region) =>
      region.parts.map((part) =>
        exact(usage.viewers[region.share])
          .over(100)
          .over(region.parts.length)
          .times(CLOUDFRONT.requestsPerTenThousand[part]),
      ),
    ),
  );
  return {
    category: "requests",
    label: "CloudFront requests",
    formula: billable.isAbove(0)
      ? `(${count(requests)} − ${count(CLOUDFRONT.freeRequests)} free) ÷ 10,000 × $${count(rate)}`
      : insideFree(requests, "requests", CLOUDFRONT.freeRequests),
    cost: billable.over(10_000).times(rate),
  };
}

function perMillionAfterFree(
  label: string,
  unit: string,
  quantity: Exact,
  free: number,
  pricePerMillion: number,
): Line {
  const billable = atLeast(0, quantity.minus(free));
  return {
    category: "requests",
    label,
    formula: billable.isAbove(0)
      ? `(${count(quantity)} − ${count(free)} free) ÷ 1,000,000 × ${money(pricePerMillion)}`
      : insideFree(quantity, unit, free),
    cost: billable.over(1_000_000).times(pricePerMillion),
  };
}

function s3Requests(usage: Usage, requests: Exact, segmentWrites: number | Exact): Line {
  const writes = usage.uploadParts.plus(segmentWrites);
  const reads = requests.times(SIZE_MODEL.originRequestPercent).over(100);
  const { uploadPartsCountedAtMbps: counted } = SIZE_MODEL;
  const basis = usage.uploadMbps === counted ? "" : `, counted at ${counted} Mbps,`;
  return {
    category: "requests",
    label: "S3 requests",
    formula: `${count(reads)} reads ÷ 1,000 × ${money(S3.readsPerThousand)} + ${count(writes)} writes${basis} ÷ 1,000 × ${money(S3.writesPerThousand)}`,
    cost: reads
      .over(1000)
      .times(S3.readsPerThousand)
      .plus(writes.over(1000).times(S3.writesPerThousand)),
  };
}

function flatRatePlanFor(
  trafficGb: Exact,
  requests: Exact,
  needsKeyValueStore: boolean,
): FlatRatePlan | null {
  return (
    CLOUDFRONT.flatRatePlans.find(
      (plan) =>
        !requests.isAbove(plan.requests) &&
        !trafficGb.isAbove(plan.transferGb) &&
        (plan.keyValueStore || !needsKeyValueStore),
    ) ?? null
  );
}

function flatRateFee(plan: FlatRatePlan, trafficGb: Exact, requests: Exact): Line {
  return {
    category: "plan",
    label: `CloudFront ${plan.name} plan`,
    formula: `${count(trafficGb, 3)} GB and ${count(requests)} requests, inside its ${count(plan.transferGb)} GB and ${count(plan.requests)} requests`,
    cost: exact(plan.fee),
  };
}

function flatRateNote(plan: FlatRatePlan | null, trafficGb: Exact): string | null {
  const largest = CLOUDFRONT.flatRatePlans[CLOUDFRONT.flatRatePlans.length - 1];
  if (!plan) {
    return `This is ${count(trafficGb.over(GB_PER_TB), 0)} TB a month. CloudFront's largest published flat-rate plan covers ${count(exact(largest.transferGb).over(GB_PER_TB))} TB, so there is no published price. AWS quotes a custom one.`;
  }
  return plan.name === "Free" || plan.name === "Pro"
    ? "A distribution that needs custom cache, origin request or response header policies needs the Business plan or higher."
    : null;
}

interface Draft {
  id: BackendId;
  name: string;
  group: BackendEstimate["group"];
  docsPath: string;
  lines: Line[];
  plan?: string | null;
  note?: string | null;
  priced?: boolean;
}

function finish(usage: Usage, draft: Draft): BackendEstimate {
  const { lines, priced = true } = draft;
  const totalOf = (category: Line["category"]) =>
    sum(lines.filter((line) => line.category === category).map((line) => line.cost)).toPlaces(2);
  const total = sum(lines.map((line) => line.cost));
  const per = (quantity: Exact, places: number) =>
    priced && quantity.isAbove(0) ? total.over(quantity).toPlaces(places) : null;
  return {
    id: draft.id,
    name: draft.name,
    group: draft.group,
    docsPath: draft.docsPath,
    total: priced ? total.toPlaces(2) : null,
    breakdown: {
      storage: totalOf("storage"),
      encoding: totalOf("encoding"),
      delivery: totalOf("delivery"),
      requests: totalOf("requests"),
      plan: totalOf("plan"),
    },
    plan: draft.plan ?? null,
    perStudent: per(usage.students, 4),
    perThousandMinutesDelivered: per(usage.deliveredMinutes.over(1000), 3),
    steps: lines.map((line) => ({
      label: line.label,
      formula: line.formula,
      amount: line.cost.toPlaces(2),
    })),
    note: draft.note ?? null,
  };
}

function s3CloudFront(usage: Usage, billing: PricingInputs["cloudFrontBilling"]): BackendEstimate {
  const identity = {
    id: "s3-cloudfront",
    name: "S3 + CloudFront",
    group: "file",
    docsPath: "/docs/video-hosting/storage",
  } as const;
  const { storedMinutes, uploadGbPerMinute, deliveredMinutes: requests } = usage;
  const originRequests = s3Requests(usage, requests, 0);
  if (billing === "flat-rate") {
    const trafficGb = usage.deliveredMinutes.times(uploadGbPerMinute);
    const plan = flatRatePlanFor(trafficGb, requests, false);
    return finish(usage, {
      ...identity,
      plan: plan?.name,
      note: flatRateNote(plan, trafficGb),
      priced: plan !== null,
      lines: [
        {
          category: "storage",
          label: "Storage",
          ...s3Storage(storedMinutes, uploadGbPerMinute, plan?.storageCreditGb ?? 0),
        },
        originRequests,
        ...(plan ? [flatRateFee(plan, trafficGb, requests)] : []),
      ],
    });
  }
  return finish(usage, {
    ...identity,
    lines: [
      { category: "storage", label: "Storage", ...s3Storage(storedMinutes, uploadGbPerMinute, 0) },
      ...cloudFrontTransfer(usage, uploadGbPerMinute),
      cloudFrontRequests(usage, requests),
      originRequests,
    ],
  });
}

function r2(usage: Usage): BackendEstimate {
  const { storedMinutes, uploadGbPerMinute, deliveredMinutes: reads } = usage;
  const gb = storedMinutes.times(uploadGbPerMinute).roundedUp();
  const billableGb = atLeast(0, gb.minus(R2.freeStorageGb));
  const readMillions = atLeast(0, reads.minus(R2.freeReads)).over(1_000_000).roundedUp();
  return finish(usage, {
    id: "r2",
    name: "Cloudflare R2",
    group: "file",
    docsPath: "/docs/video-hosting/storage",
    lines: [
      {
        category: "storage",
        label: "Storage",
        formula: billableGb.isAbove(0)
          ? sentence(
              `${sizeFormula(storedMinutes, uploadGbPerMinute)}, rounded up`,
              `(${count(gb)} GB − ${count(R2.freeStorageGb)} GB free) × ${money(R2.storagePerGbMonth)}`,
            )
          : `${sizeFormula(storedMinutes, uploadGbPerMinute)}, inside the free ${count(R2.freeStorageGb)} GB`,
        cost: billableGb.times(R2.storagePerGbMonth),
      },
      {
        category: "requests",
        label: "Reads",
        formula: readMillions.isAbove(0)
          ? `(${count(reads)} − ${count(R2.freeReads)} free) ÷ 1,000,000, rounded up, × ${money(R2.readsPerMillion)}`
          : insideFree(reads, "reads", R2.freeReads),
        cost: readMillions.times(R2.readsPerMillion),
      },
      {
        category: "delivery",
        label: "Egress",
        formula: `${sizeFormula(reads, uploadGbPerMinute)}, free`,
        cost: exact(R2.egressPerGb),
      },
    ],
  });
}

function cloudflareStream(usage: Usage): BackendEstimate {
  const { storedMinutes, deliveredMinutes } = usage;
  const { storageBlockMinutes, storagePerBlock, deliveryPerThousandMinutes } = CLOUDFLARE_STREAM;
  return finish(usage, {
    id: "cloudflare",
    name: "Cloudflare Stream",
    group: "adaptive",
    docsPath: "/docs/video-hosting/cloudflare",
    lines: [
      {
        category: "storage",
        label: "Storage",
        formula: `${count(storedMinutes)} min ÷ ${count(storageBlockMinutes)}, rounded up, × ${money(storagePerBlock)}`,
        cost: storedMinutes.over(storageBlockMinutes).roundedUp().times(storagePerBlock),
      },
      {
        category: "delivery",
        label: "Delivery",
        formula: `${count(deliveredMinutes)} min ÷ 1,000 × ${money(deliveryPerThousandMinutes)}`,
        cost: deliveredMinutes.over(1000).times(deliveryPerThousandMinutes),
      },
    ],
  });
}

function muxDeliveryFormula(delivered: Exact, perResolution: Exact, slices: TierSlice[]): string {
  if (slices.length === 0) {
    return insideFree(delivered, "min", MUX.freeDeliveredMinutes);
  }
  const billable = `(${count(delivered)} − ${count(MUX.freeDeliveredMinutes)} free) ÷ 2 = ${count(perResolution)} min`;
  return slices.length > 1
    ? sentence(billable, tieredFormula(slices, "min", slices[0].price))
    : `${billable} × ${money(slices[0].price)}`;
}

function mux(usage: Usage, quality: "basic" | "plus"): BackendEstimate {
  const { storedMinutes, newMinutes, deliveredMinutes } = usage;
  const storage = sliceByTier(storedMinutes, MUX.storagePerMinute.at1080p);
  const input = sliceByTier(newMinutes, MUX.inputPlusPerMinute.at1080p);
  const perResolution = atLeast(0, deliveredMinutes.minus(MUX.freeDeliveredMinutes)).over(2);
  const delivery = (tiers: Tier[], label: string): Line => {
    const slices = sliceByTier(perResolution, tiers);
    return {
      category: "delivery",
      label,
      formula: muxDeliveryFormula(deliveredMinutes, perResolution, slices),
      cost: costOf(slices),
    };
  };
  const usageLines: Line[] = [
    {
      category: "storage",
      label: "Storage",
      formula: tieredFormula(storage, "min", MUX.storagePerMinute.at1080p[0].price),
      cost: costOf(storage),
    },
    ...(quality === "plus"
      ? [
          {
            category: "encoding",
            label: "Input",
            formula: tieredFormula(input, "new min", MUX.inputPlusPerMinute.at1080p[0].price),
            cost: costOf(input),
          } satisfies Line,
        ]
      : []),
    delivery(MUX.deliveryPerMinute.upTo720p, "Delivery up to 720p"),
    delivery(MUX.deliveryPerMinute.at1080p, "Delivery at 1080p"),
  ];
  const used = sum(usageLines.map((line) => line.cost));
  const adjustments = MUX.plans.map((plan) => ({
    plan,
    cost: exact(plan.fee).minus(lesser(used, exact(plan.includedUsage))),
  }));
  const cheapest = adjustments.reduce((best, option) =>
    best.cost.isAbove(option.cost) ? option : best,
  );
  return finish(usage, {
    id: `mux-${quality}`,
    name: `Mux ${quality}`,
    group: "adaptive",
    docsPath: "/docs/video-hosting/mux",
    plan: cheapest.plan.name,
    lines: [
      ...usageLines,
      {
        category: "plan",
        label: `${cheapest.plan.name} plan`,
        formula: `${money(cheapest.plan.fee)} fee, less usage covered by its ${money(cheapest.plan.includedUsage)} allowance`,
        cost: cheapest.cost,
      },
    ],
  });
}

function bunny(usage: Usage, network: "standard" | "volume"): BackendEstimate {
  const { storedMinutes, deliveredMinutes, streamedGbPerMinute, viewers } = usage;
  const storedGbPerMinute = usage.renditionsGbPerMinute.plus(usage.uploadGbPerMinute);
  const deliveredGb = deliveredMinutes.times(streamedGbPerMinute);
  const size = sizeFormula(deliveredMinutes, streamedGbPerMinute);
  const storage: Line = {
    category: "storage",
    label: "Storage",
    formula: `${sizeFormula(storedMinutes, storedGbPerMinute)} × ${money(BUNNY.storageFirstRegionPerGbMonth)}`,
    cost: storedMinutes.times(storedGbPerMinute).times(BUNNY.storageFirstRegionPerGbMonth),
  };
  const tiers = BUNNY.volumeNetworkPerGb;
  const largestTierGb = tiers[tiers.length - 1].upTo;
  const priced = network === "standard" || !deliveredGb.isAbove(largestTierGb);
  const rates = BUNNY.standardNetworkPerGb;
  const regions = [
    {
      label: "North America and Europe",
      share: viewers.northAmericaEurope,
      price: rates.northAmericaEurope,
    },
    { label: "Southeast Asia", share: viewers.southeastAsia, price: rates.asiaOceania },
    { label: "South America", share: viewers.southAmerica, price: rates.southAmerica },
  ].filter((region) => region.share > 0);
  const volumeSlices = sliceByTier(deliveredGb, tiers);
  const delivery: Line[] =
    network === "standard"
      ? regions.map((region) => ({
          category: "delivery",
          label: `Delivery, ${region.label}`,
          formula:
            region.share === 100
              ? `${size} × ${money(region.price)}`
              : `${size}. ${count(region.share)}% of it × ${money(region.price)}`,
          cost: deliveredGb.times(region.share).over(100).times(region.price),
        }))
      : [
          {
            category: "delivery",
            label: "Delivery",
            formula: pricedSize(
              deliveredMinutes,
              streamedGbPerMinute,
              volumeSlices,
              tiers[0].price,
            ),
            cost: costOf(volumeSlices),
          },
        ];
  const lines = [storage, ...(priced ? delivery : [])];
  const topUp = atLeast(0, exact(BUNNY.minimumPerMonth).minus(sum(lines.map((line) => line.cost))));
  if (priced && topUp.isAbove(0)) {
    lines.push({
      category: "plan",
      label: "Account minimum",
      formula: `tops the month up to ${money(BUNNY.minimumPerMonth)}`,
      cost: topUp,
    });
  }
  return finish(usage, {
    id: `bunny-${network}`,
    name: network === "standard" ? "Bunny Standard" : "Bunny Volume",
    group: "adaptive",
    docsPath: "/docs/video-hosting/bunny",
    priced,
    note: priced
      ? null
      : `This is ${count(deliveredGb.over(GB_PER_TB), 0)} TB a month. Bunny's published Volume rates stop at ${count(exact(largestTierGb).over(GB_PER_TB))} TB, so there is no published price.`,
    lines,
  });
}

function mediaConvert(usage: Usage, billing: PricingInputs["cloudFrontBilling"]): BackendEstimate {
  const identity = {
    id: "mediaconvert",
    name: "MediaConvert + S3 + CloudFront",
    group: "adaptive",
    docsPath: "/docs/video-hosting/mediaconvert",
  } as const;
  const { storedMinutes, newMinutes, deliveredMinutes, streamedGbPerMinute } = usage;
  const storedGbPerMinute = usage.renditionsGbPerMinute.plus(usage.uploadGbPerMinute);
  const normalizedPerMinute = sum(
    SIZE_MODEL.renditions.map(({ definition }) =>
      exact(MEDIACONVERT.basicMultipliers[definition].upTo30fps),
    ),
  );
  const normalized = sliceByTier(
    newMinutes.times(normalizedPerMinute),
    MEDIACONVERT.basicPerNormalizedMinute,
  );
  const encoding: Line = {
    category: "encoding",
    label: "Encoding",
    formula:
      normalized.length > 1
        ? sentence(
            `${count(newMinutes)} new min × ${count(normalizedPerMinute)} normalized min each`,
            tieredFormula(normalized, "min", normalized[0].price),
          )
        : `${count(newMinutes)} new min × ${count(normalizedPerMinute)} normalized min each × ${money(MEDIACONVERT.basicPerNormalizedMinute[0].price)}`,
    cost: costOf(normalized),
  };
  const requests = deliveredMinutes.times(SIZE_MODEL.segmentsPerMinute);
  const segmentWrites = newMinutes
    .times(SIZE_MODEL.renditions.length)
    .times(SIZE_MODEL.segmentsPerMinute);
  const originRequests = s3Requests(usage, requests, segmentWrites);
  if (billing === "flat-rate") {
    const trafficGb = deliveredMinutes.times(streamedGbPerMinute);
    const plan = flatRatePlanFor(trafficGb, requests, true);
    return finish(usage, {
      ...identity,
      plan: plan?.name,
      note: flatRateNote(plan, trafficGb),
      priced: plan !== null,
      lines: [
        {
          category: "storage",
          label: "Storage",
          ...s3Storage(storedMinutes, storedGbPerMinute, plan?.storageCreditGb ?? 0),
        },
        encoding,
        originRequests,
        ...(plan ? [flatRateFee(plan, trafficGb, requests)] : []),
      ],
    });
  }
  return finish(usage, {
    ...identity,
    lines: [
      { category: "storage", label: "Storage", ...s3Storage(storedMinutes, storedGbPerMinute, 0) },
      encoding,
      ...cloudFrontTransfer(usage, streamedGbPerMinute),
      cloudFrontRequests(usage, requests),
      perMillionAfterFree(
        "CloudFront Functions",
        "runs",
        requests,
        CLOUDFRONT.freeFunctionInvocations,
        CLOUDFRONT.functionsPerMillion,
      ),
      perMillionAfterFree(
        "KeyValueStore reads",
        "reads",
        requests,
        CLOUDFRONT.freeKeyValueStoreReads,
        CLOUDFRONT.keyValueStoreReadsPerMillion,
      ),
      originRequests,
    ],
  });
}

export function estimate(inputs: PricingInputs): BackendEstimate[] {
  assertUsable(inputs);
  const usage = usageOf(inputs);
  return [
    s3CloudFront(usage, inputs.cloudFrontBilling),
    r2(usage),
    cloudflareStream(usage),
    mux(usage, "basic"),
    mux(usage, "plus"),
    bunny(usage, "standard"),
    bunny(usage, "volume"),
    mediaConvert(usage, inputs.cloudFrontBilling),
  ];
}
