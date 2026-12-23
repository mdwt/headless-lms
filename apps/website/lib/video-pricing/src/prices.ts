export const PRICES_AS_OF = "2026-12-23";

export interface Source {
  label: string;
  url: string;
}

export interface Tier {
  upTo: number | null;
  price: number;
}

export interface FlatRatePlan {
  name: string;
  fee: number;
  transferGb: number;
  requests: number;
  storageCreditGb: number;
  keyValueStore: boolean;
}

export interface MuxPlan {
  name: string;
  fee: number;
  includedUsage: number;
}

export const GB_PER_TB = 1024;

export const S3 = {
  sources: {
    pricing: { label: "S3 pricing", url: "https://aws.amazon.com/s3/pricing/" },
    priceList: {
      label: "S3 price list file for US East",
      url: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-1/index.json",
    },
    transferPriceList: {
      label: "Data transfer price list file for US East",
      url: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/us-east-1/index.json",
    },
  } satisfies Record<string, Source>,
  storagePerGbMonth: [
    { upTo: 50 * GB_PER_TB, price: 0.023 },
    { upTo: 500 * GB_PER_TB, price: 0.022 },
    { upTo: null, price: 0.021 },
  ] satisfies Tier[],
  writesPerThousand: 0.005,
  readsPerThousand: 0.0004,
  transferToCloudFrontPerGb: 0,
  internetFreeGb: 100,
  internetPerGb: [
    { upTo: 10 * GB_PER_TB, price: 0.09 },
    { upTo: 50 * GB_PER_TB, price: 0.085 },
    { upTo: 150 * GB_PER_TB, price: 0.07 },
    { upTo: null, price: 0.05 },
  ] satisfies Tier[],
};

export const CLOUDFRONT = {
  sources: {
    payAsYouGoPricing: {
      label: "CloudFront pay-as-you-go pricing",
      url: "https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/",
    },
    priceList: {
      label: "CloudFront price list",
      url: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.json",
    },
    flatRatePricing: {
      label: "CloudFront flat-rate pricing",
      url: "https://aws.amazon.com/cloudfront/pricing/",
    },
    flatRateDocs: {
      label: "Flat-rate plan documentation",
      url: "https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html",
    },
  } satisfies Record<string, Source>,
  freeTransferGb: 1 * GB_PER_TB,
  freeRequests: 10_000_000,
  freeFunctionInvocations: 2_000_000,
  freeKeyValueStoreReads: 2_000_000,
  functionsPerMillion: 0.1,
  keyValueStoreReadsPerMillion: 0.03,
  keyValueStoreApiPerThousand: 1,
  transferPerGb: {
    unitedStates: [
      { upTo: 10 * GB_PER_TB, price: 0.085 },
      { upTo: 50 * GB_PER_TB, price: 0.08 },
      { upTo: 150 * GB_PER_TB, price: 0.06 },
      { upTo: 500 * GB_PER_TB, price: 0.04 },
      { upTo: 1024 * GB_PER_TB, price: 0.03 },
      { upTo: 5120 * GB_PER_TB, price: 0.025 },
      { upTo: null, price: 0.02 },
    ],
    europe: [
      { upTo: 10 * GB_PER_TB, price: 0.085 },
      { upTo: 50 * GB_PER_TB, price: 0.08 },
      { upTo: 150 * GB_PER_TB, price: 0.06 },
      { upTo: 500 * GB_PER_TB, price: 0.04 },
      { upTo: 1024 * GB_PER_TB, price: 0.03 },
      { upTo: 5120 * GB_PER_TB, price: 0.025 },
      { upTo: null, price: 0.02 },
    ],
    southeastAsia: [
      { upTo: 10 * GB_PER_TB, price: 0.12 },
      { upTo: 50 * GB_PER_TB, price: 0.1 },
      { upTo: 150 * GB_PER_TB, price: 0.095 },
      { upTo: 500 * GB_PER_TB, price: 0.09 },
      { upTo: 1024 * GB_PER_TB, price: 0.08 },
      { upTo: 5120 * GB_PER_TB, price: 0.07 },
      { upTo: null, price: 0.06 },
    ],
    southAmerica: [
      { upTo: 10 * GB_PER_TB, price: 0.11 },
      { upTo: 50 * GB_PER_TB, price: 0.105 },
      { upTo: 150 * GB_PER_TB, price: 0.09 },
      { upTo: 500 * GB_PER_TB, price: 0.08 },
      { upTo: 1024 * GB_PER_TB, price: 0.06 },
      { upTo: 5120 * GB_PER_TB, price: 0.05 },
      { upTo: null, price: 0.04 },
    ],
    india: [
      { upTo: 10 * GB_PER_TB, price: 0.109 },
      { upTo: 50 * GB_PER_TB, price: 0.085 },
      { upTo: 150 * GB_PER_TB, price: 0.082 },
      { upTo: 500 * GB_PER_TB, price: 0.08 },
      { upTo: 1024 * GB_PER_TB, price: 0.078 },
      { upTo: 5120 * GB_PER_TB, price: 0.075 },
      { upTo: null, price: 0.072 },
    ],
  } satisfies Record<string, Tier[]>,
  requestsPerTenThousand: {
    unitedStates: 0.01,
    europe: 0.012,
    southeastAsia: 0.012,
    southAmerica: 0.022,
    india: 0.012,
  },
  flatRatePlans: [
    {
      name: "Free",
      fee: 0,
      transferGb: 100,
      requests: 1_000_000,
      storageCreditGb: 5,
      keyValueStore: false,
    },
    {
      name: "Pro",
      fee: 15,
      transferGb: 50 * GB_PER_TB,
      requests: 10_000_000,
      storageCreditGb: 50,
      keyValueStore: true,
    },
    {
      name: "Business",
      fee: 200,
      transferGb: 50 * GB_PER_TB,
      requests: 125_000_000,
      storageCreditGb: 1 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 50 TB",
      fee: 1000,
      transferGb: 50 * GB_PER_TB,
      requests: 500_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 75 TB",
      fee: 1450,
      transferGb: 75 * GB_PER_TB,
      requests: 750_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 125 TB",
      fee: 2250,
      transferGb: 125 * GB_PER_TB,
      requests: 1_250_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 200 TB",
      fee: 3500,
      transferGb: 200 * GB_PER_TB,
      requests: 2_000_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 350 TB",
      fee: 6000,
      transferGb: 350 * GB_PER_TB,
      requests: 3_500_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
    {
      name: "Premium 600 TB",
      fee: 10000,
      transferGb: 600 * GB_PER_TB,
      requests: 6_000_000_000,
      storageCreditGb: 5 * GB_PER_TB,
      keyValueStore: true,
    },
  ] satisfies FlatRatePlan[],
};

export const R2 = {
  sources: {
    pricing: { label: "R2 pricing", url: "https://developers.cloudflare.com/r2/pricing/" },
    priceChange: {
      label: "R2 price change notice of 2026-12-08",
      url: "https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/",
    },
  } satisfies Record<string, Source>,
  storagePerGbMonth: 0.0185,
  storagePerGbMonthBefore2027: 0.015,
  writesPerMillion: 4.5,
  readsPerMillion: 0.36,
  egressPerGb: 0,
  freeStorageGb: 10,
  freeWrites: 1_000_000,
  freeReads: 10_000_000,
};

export const CLOUDFLARE_STREAM = {
  sources: {
    pricing: { label: "Stream pricing", url: "https://developers.cloudflare.com/stream/pricing/" },
    product: { label: "Stream product page", url: "https://www.cloudflare.com/products/stream/" },
  } satisfies Record<string, Source>,
  storageBlockMinutes: 1000,
  storagePerBlock: 5,
  deliveryPerThousandMinutes: 1,
  encoding: 0,
};

export const MUX = {
  sources: {
    pricing: { label: "Mux pricing", url: "https://www.mux.com/pricing" },
    docs: { label: "Mux pricing documentation", url: "https://www.mux.com/docs/pricing/overview" },
  } satisfies Record<string, Source>,
  freePlan: { name: "Free", fee: 0, storedVideos: 10 },
  plans: [
    { name: "Pay as you go", fee: 0, includedUsage: 20 },
    { name: "Launch", fee: 20, includedUsage: 100 },
    { name: "Scale", fee: 500, includedUsage: 1000 },
  ] satisfies MuxPlan[],
  freeDeliveredMinutes: 100_000,
  inputBasic: 0,
  inputPlusPerMinute: {
    upTo720p: [
      { upTo: 5_000, price: 0.025 },
      { upTo: 15_000, price: 0.02375 },
      { upTo: 25_000, price: 0.023125 },
      { upTo: null, price: 0.0225 },
    ] satisfies Tier[],
    at1080p: [
      { upTo: 5_000, price: 0.03125 },
      { upTo: 15_000, price: 0.029688 },
      { upTo: 25_000, price: 0.028906 },
      { upTo: null, price: 0.028125 },
    ] satisfies Tier[],
  },
  storagePerMinute: {
    upTo720p: [
      { upTo: 50_000, price: 0.0024 },
      { upTo: 150_000, price: 0.00232 },
      { upTo: 250_000, price: 0.00228 },
      { upTo: null, price: 0.00224 },
    ] satisfies Tier[],
    at1080p: [
      { upTo: 50_000, price: 0.003 },
      { upTo: 150_000, price: 0.0029 },
      { upTo: 250_000, price: 0.00285 },
      { upTo: null, price: 0.0028 },
    ] satisfies Tier[],
  },
  deliveryPerMinute: {
    upTo720p: [
      { upTo: 500_000, price: 0.0008 },
      { upTo: 1_000_000, price: 0.00076 },
      { upTo: 2_000_000, price: 0.00072 },
      { upTo: 6_000_000, price: 0.00067 },
      { upTo: 10_000_000, price: 0.00061 },
      { upTo: null, price: 0.00056 },
    ] satisfies Tier[],
    at1080p: [
      { upTo: 500_000, price: 0.001 },
      { upTo: 1_000_000, price: 0.00095 },
      { upTo: 2_000_000, price: 0.0009 },
      { upTo: 6_000_000, price: 0.000838 },
      { upTo: 10_000_000, price: 0.000763 },
      { upTo: null, price: 0.0007 },
    ] satisfies Tier[],
  },
  coldStorageDiscountPercent: { after30Days: 40, after90Days: 60 },
  drmPerMonth: 100,
  drmPerPlay: 0.003,
  customDomainPerMonth: 100,
};

export const BUNNY = {
  sources: {
    pricing: { label: "Bunny Stream pricing", url: "https://bunny.net/pricing/stream/" },
    docs: { label: "Stream pricing documentation", url: "https://bunny.net/docs/stream/pricing" },
    cdnPricing: { label: "Bunny CDN pricing", url: "https://bunny.net/pricing/cdn/" },
    minimumUsage: {
      label: "Minimum monthly usage",
      url: "https://bunny.net/docs/billing/add-funds",
    },
  } satisfies Record<string, Source>,
  storageFirstRegionPerGbMonth: 0.01,
  storageSecondRegionPerGbMonth: 0.01,
  storageFurtherRegionPerGbMonth: 0.005,
  standardEncoding: 0,
  premiumEncodingPerMinute: { upTo480p: 0.025, upTo1080p: 0.05, upTo2160p: 0.15 },
  standardNetworkPerGb: {
    northAmericaEurope: 0.01,
    asiaOceania: 0.03,
    southAmerica: 0.045,
    middleEastAfrica: 0.06,
  },
  volumeNetworkPerGb: [
    { upTo: 500 * GB_PER_TB, price: 0.005 },
    { upTo: 1000 * GB_PER_TB, price: 0.004 },
    { upTo: 2000 * GB_PER_TB, price: 0.002 },
  ] satisfies Tier[],
  enterpriseDrmPerLibrary: 99,
  minimumPerMonth: 1,
};

export const MEDIACONVERT = {
  sources: {
    pricing: { label: "MediaConvert pricing", url: "https://aws.amazon.com/mediaconvert/pricing/" },
    priceList: {
      label: "MediaConvert price list file for US East",
      url: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSElementalMediaConvert/current/us-east-1/index.json",
    },
  } satisfies Record<string, Source>,
  basicPerNormalizedMinute: [
    { upTo: 100_000, price: 0.0075 },
    { upTo: 1_000_000, price: 0.0053 },
    { upTo: 20_000_000, price: 0.0038 },
    { upTo: null, price: 0.0019 },
  ] satisfies Tier[],
  basicMultipliers: {
    sd: { upTo30fps: 1, upTo60fps: 1.25, upTo120fps: 1.5 },
    hd: { upTo30fps: 2, upTo60fps: 2.5, upTo120fps: 3 },
    uhd: { upTo30fps: 4, upTo60fps: 5, upTo120fps: 6 },
  },
  audioOnlyMultiplier: 0.4,
};
