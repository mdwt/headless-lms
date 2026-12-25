"use client";

import dynamic from "next/dynamic";

const Calculator = dynamic(() =>
  import("./calculator").then((module) => module.VideoPricingCalculator),
);

export function VideoPricingCalculator() {
  return <Calculator />;
}
