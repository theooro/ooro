import { UNASSIGNABLE_DISPLAY_STATES } from "../../apps/api/src/domain/campaign-publish";

export type TargetScreen = { screenId: string; screenName: string; screenType?: string; city?: string; area?: string; state?: string; connectivity?: string; vehicleIdentifier?: string | null };

export const isAssignable = (screen: TargetScreen) => !UNASSIGNABLE_DISPLAY_STATES.includes(screen.state ?? "");

export function filterScreens<T extends TargetScreen>(screens: T[], type: string, query: string): T[] {
  const needle = query.trim().toLowerCase();
  return screens.filter(screen => (type === "ALL" || screen.screenType === type)
    && (!needle || [screen.screenName, screen.vehicleIdentifier, screen.city, screen.area].some(value => value?.toLowerCase().includes(needle))));
}

/** Add up to `count` more available screens from the list, in the order shown. */
export function addScreens(selected: string[], from: TargetScreen[], count: number): string[] {
  if (!Number.isInteger(count) || count < 1) return selected;
  const extra = from.filter(screen => isAssignable(screen) && !selected.includes(screen.screenId)).slice(0, count);
  return [...selected, ...extra.map(screen => screen.screenId)];
}

export function targetingSummary(selected: string[], screens: TargetScreen[]) {
  const byId = new Map(screens.map(screen => [screen.screenId, screen]));
  const chosen = selected.map(id => byId.get(id));
  return {
    selected: selected.length,
    available: screens.filter(isAssignable).length,
    offline: chosen.filter(screen => screen && isAssignable(screen) && screen.connectivity !== "ONLINE").length,
    unavailable: chosen.filter(screen => !screen || !isAssignable(screen)).length,
  };
}
