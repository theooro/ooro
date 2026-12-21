import { NextResponse } from "next/server";
import { createSelfServeForecast, getSelfServeForecastAssumptions } from "@/lib/self-serve-forecast";

export async function POST(request: Request) {
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const budget = Number(input?.budget); const latitude = Number(input?.latitude); const longitude = Number(input?.longitude); const radiusKm = Number(input?.radiusKm);
  const deliveryTier = input?.deliveryTier === "PREMIUM_PLUS" ? "PREMIUM_PLUS" : input?.deliveryTier === undefined || input?.deliveryTier === "STANDARD" ? "STANDARD" : null;
  if (!Number.isFinite(budget)) return NextResponse.json({ error: { code: "MINIMUM_BUDGET", message: "Enter a valid campaign budget." } }, { status: 422 });
  if (![latitude, longitude, radiusKm].every(Number.isFinite) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || radiusKm < 1 || radiusKm > 10) return NextResponse.json({ error: { message: "Choose a valid location and radius between 1 km and 10 km." } }, { status: 422 });
  if (!deliveryTier) return NextResponse.json({ error: { message: "Choose a valid delivery tier." } }, { status: 422 });
  try {
    // Validate and calculate from one persisted settings snapshot so a
    // concurrent Admin change cannot produce a forecast below its minimum.
    const assumptions = await getSelfServeForecastAssumptions();
    if (budget < assumptions.minimumSelfServeBudget) return NextResponse.json({ error: { code: "MINIMUM_BUDGET", minimumBudget: assumptions.minimumSelfServeBudget, message: `Minimum OORO campaign budget is ₹${assumptions.minimumSelfServeBudget}.` } }, { status: 422 });
    const forecast = await createSelfServeForecast({ budget, latitude, longitude, radiusKm, deliveryTier }, assumptions);
    return NextResponse.json({ estimatedImpressionsLow: forecast.estimatedImpressionsLow, estimatedImpressionsHigh: forecast.estimatedImpressionsHigh, campaignDays: forecast.campaignDays, radiusKm: forecast.radiusKm, availability: forecast.availability, confidence: forecast.confidence, budget, location: String(input?.location ?? ""), deliveryTier, forecastVersion: forecast.forecastVersion, generatedAt: forecast.generatedAt.toISOString(), forecastExpiresAt: forecast.forecastExpiresAt.toISOString() });
  } catch (error) {
    const details = error instanceof Error ? { name: error.name, message: error.message } : { name: "UnknownError", message: "Unknown forecast failure" };
    console.error("[forecast] unavailable", details);
    return NextResponse.json({ error: { code: "FORECAST_SERVICE_UNAVAILABLE", message: "Forecast is temporarily unavailable. Please try again." } }, { status: 503 });
  }
}
