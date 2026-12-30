import assert from "node:assert/strict";
import { test } from "node:test";
import { assertMinimumForecastBudget, MinimumForecastBudgetError } from "./self-serve-forecast";

test("forecast minimum is enforced against the configured amount", () => {
  assert.throws(() => assertMinimumForecastBudget(999, 1000), (error: unknown) => error instanceof MinimumForecastBudgetError && error.minimum === 1000);
  assert.throws(() => assertMinimumForecastBudget(NaN, 1000), MinimumForecastBudgetError);
  assert.doesNotThrow(() => assertMinimumForecastBudget(1000, 1000));
});
