/** How figures are written, the same in every output. */

export function duration(totalSeconds) {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) return "n/a";
  const s = Math.round(totalSeconds);
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(r).padStart(2, "0")}s`;
}

export const percent = (share) => (share === null || share === undefined ? "n/a" : `${Math.round(share * 100)}%`);

export const integer = (n) => (n === null || n === undefined ? "n/a" : Math.round(n).toLocaleString("en-US"));

export const dollars = (n) =>
  n === null || n === undefined ? "n/a" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const day = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");

export const short = (sha) => String(sha ?? "").slice(0, 7);

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
