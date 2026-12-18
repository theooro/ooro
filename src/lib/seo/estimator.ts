export interface PlanningInputs { screens: number; days: number; budget: number }
export function calculatePlanning(input: PlanningInputs) {
  const screens = Math.min(1000, Math.max(1, Math.floor(Number.isFinite(input.screens) ? input.screens : 1)));
  const days = Math.min(365, Math.max(1, Math.floor(Number.isFinite(input.days) ? input.days : 1)));
  const budget = Math.min(10000000, Math.max(500, Number.isFinite(input.budget) ? input.budget : 500));
  return { screens, days, budget, screenDays: screens * days, modelledOpportunities: screens * days * 12 * 2, budgetPerDay: budget / days };
}
