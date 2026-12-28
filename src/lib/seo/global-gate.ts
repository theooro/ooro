import type { GlobalMarket } from "../../data/seo/global-markets";
import { densityGate, type QualityDecision } from "./quality-gate";
/** A country blueprint has no local pricing, status of operations or corridor data yet, so it cannot pass. */
export function marketGate(market: GlobalMarket): QualityDecision {
  return densityGate({ profile: market.vehicles, references: market.metros, pricingContext: false, statusLabelled: true, uniqueShare: 0 });
}
