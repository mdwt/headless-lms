import type { PricingInputs } from "./model";

export type ScenarioId =
  "solo-creator" | "growing-school" | "large-academy" | "multi-tenant-platform";

export interface Scenario {
  id: ScenarioId;
  name: string;
  description: string;
  inputs: PricingInputs;
}

export const SCENARIOS: Scenario[] = [
  {
    id: "solo-creator",
    name: "Solo creator",
    description: "50 videos, 100 students",
    inputs: {
      videos: 50,
      averageMinutes: 8,
      students: 100,
      minutesPerStudent: 60,
      newMinutesPerMonth: 40,
      viewers: { northAmericaEurope: 100, southeastAsia: 0, southAmerica: 0 },
      uploadMbps: 8,
      cloudFrontBilling: "pay-as-you-go",
    },
  },
  {
    id: "growing-school",
    name: "Growing school",
    description: "500 videos, 2,500 students",
    inputs: {
      videos: 500,
      averageMinutes: 10,
      students: 2_500,
      minutesPerStudent: 90,
      newMinutesPerMonth: 250,
      viewers: { northAmericaEurope: 100, southeastAsia: 0, southAmerica: 0 },
      uploadMbps: 8,
      cloudFrontBilling: "pay-as-you-go",
    },
  },
  {
    id: "large-academy",
    name: "Large academy",
    description: "3,000 videos, 30,000 students",
    inputs: {
      videos: 3_000,
      averageMinutes: 12,
      students: 30_000,
      minutesPerStudent: 120,
      newMinutesPerMonth: 1_200,
      viewers: { northAmericaEurope: 40, southeastAsia: 40, southAmerica: 20 },
      uploadMbps: 8,
      cloudFrontBilling: "pay-as-you-go",
    },
  },
  {
    id: "multi-tenant-platform",
    name: "Multi-tenant platform",
    description: "30,000 videos, 200,000 students",
    inputs: {
      videos: 30_000,
      averageMinutes: 10,
      students: 200_000,
      minutesPerStudent: 60,
      newMinutesPerMonth: 10_000,
      viewers: { northAmericaEurope: 100, southeastAsia: 0, southAmerica: 0 },
      uploadMbps: 8,
      cloudFrontBilling: "pay-as-you-go",
    },
  },
];
