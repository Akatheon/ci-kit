/**
 * GitHub's list price per billed minute for its standard hosted runners, as published at
 * https://docs.github.com/en/billing/reference/actions-runner-pricing (read December 8, 2026).
 *
 * Used for private repositories only: standard hosted runners cost nothing in public repositories, so a dollar figure
 * there would be invented. Larger runners, ARM runners and anything this table does not know stay unpriced (minutes
 * only) rather than guessed. Negotiated contracts differ: every dollar figure is labelled as list price.
 */
export const LIST_PRICE_CHECKED = "December 8, 2026";
export const LIST_PRICE_SOURCE = "https://docs.github.com/en/billing/reference/actions-runner-pricing";

const STANDARD = [
  { os: "Linux", perMinute: 0.006, test: (l) => /^ubuntu-(latest|2\d\.04)$/.test(l) },
  { os: "Windows", perMinute: 0.01, test: (l) => /^windows-(latest|20\d\d)$/.test(l) },
  { os: "macOS", perMinute: 0.062, test: (l) => /^macos-(latest|1\d|2\d)$/.test(l) },
];

/**
 * What one job's runner costs a minute at list price, from its labels: `{ os, perMinute }`, `{ selfHosted: true }`
 * (GitHub bills no minutes for these), or `{ unknown: label }`.
 */
export function runnerPrice(labels = []) {
  const list = labels.map((l) => String(l).toLowerCase());
  if (list.includes("self-hosted")) return { selfHosted: true };
  for (const label of list) {
    const hit = STANDARD.find((s) => s.test(label));
    if (hit) return { os: hit.os, perMinute: hit.perMinute };
  }
  return { unknown: list.join(", ") || "no label" };
}
