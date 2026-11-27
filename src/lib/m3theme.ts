import { Hct, MaterialDynamicColors, SchemeTonalSpot, argbFromHex, hexFromArgb, type DynamicColor } from "@material/material-color-utilities";

export const M3_SEEDS = ["#3b6fe0", "#6750a4", "#00897b", "#d9480f", "#c2185b", "#2e7d32", "#f9a825", "#546e7a"];

const VARS = [
  "--bg-app", "--bg-panel", "--bg-hover", "--bg-selected", "--bg-sunken", "--fg", "--fg-muted", "--fg-subtle", "--line", "--line-strong",
  "--accent", "--accent-fg", "--danger", "--side-hover", "--side-selected", "--side-card",
  "--m3-primary-container", "--m3-on-primary-container", "--m3-secondary-container", "--m3-on-secondary-container",
  "--m3-tertiary-container", "--m3-on-tertiary-container", "--m3-surface-low", "--m3-surface-container", "--m3-surface-high", "--m3-surface-highest", "--m3-scrim",
];

/** Generates a Material 3 tonal-spot scheme from a seed colour and writes it as CSS variables (Android only). */
export function applyMaterialTheme(seed: string, dark: boolean) {
  const scheme = new SchemeTonalSpot(Hct.fromInt(argbFromHex(seed)), dark, 0);
  const c = (d: DynamicColor) => hexFromArgb(d.getArgb(scheme));
  const M = MaterialDynamicColors;
  const s = document.documentElement.style;
  const set = (k: string, v: string) => s.setProperty(k, v);
  set("--bg-app", c(M.surface));
  set("--bg-panel", c(M.surface));
  set("--bg-hover", c(M.surfaceContainerHigh));
  set("--bg-selected", c(M.secondaryContainer));
  set("--bg-sunken", c(M.surfaceContainerLow));
  set("--fg", c(M.onSurface));
  set("--fg-muted", c(M.onSurfaceVariant));
  set("--fg-subtle", c(M.outline));
  set("--line", c(M.outlineVariant));
  set("--line-strong", c(M.outline));
  set("--accent", c(M.primary));
  set("--accent-fg", c(M.onPrimary));
  set("--danger", c(M.error));
  set("--side-hover", c(M.surfaceContainerHigh));
  set("--side-selected", c(M.secondaryContainer));
  set("--side-card", c(M.surfaceContainerHigh));
  set("--m3-primary-container", c(M.primaryContainer));
  set("--m3-on-primary-container", c(M.onPrimaryContainer));
  set("--m3-secondary-container", c(M.secondaryContainer));
  set("--m3-on-secondary-container", c(M.onSecondaryContainer));
  set("--m3-tertiary-container", c(M.tertiaryContainer));
  set("--m3-on-tertiary-container", c(M.onTertiaryContainer));
  set("--m3-surface-low", c(M.surfaceContainerLow));
  set("--m3-surface-container", c(M.surfaceContainer));
  set("--m3-surface-high", c(M.surfaceContainerHigh));
  set("--m3-surface-highest", c(M.surfaceContainerHighest));
  set("--m3-scrim", dark ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.4)");
}

export function clearMaterialTheme() {
  const s = document.documentElement.style;
  for (const v of VARS) s.removeProperty(v);
}
