/** Reveal an already server-rendered streaming boundary when its reveal script
 * cannot run. The selectors are route-scoped and only parsed with JS disabled. */
export function NoScriptFallback({ scope }: { scope: "home" | "studio" }) {
  const root = scope === "home" ? ".orbit-site" : ".vehicle-studio";
  const css = `body>div[hidden]:has(>${root}){display:block!important}
body:has(>div[hidden]>${root})>main[aria-busy=true]{display:none!important}
${scope === "home" ? ".orbit-site .orbit-hero-visual-chapter{min-height:var(--hero-stage-height)}.orbit-site .orbit-hero-visual-chapter .orbit-hero-visual{position:relative;top:auto}.orbit-site .orbit-hero-copy{position:relative;top:auto}" : ""}`;
  return <noscript><style>{css}</style></noscript>;
}
