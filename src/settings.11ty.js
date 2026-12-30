import { readFileSync } from "node:fs";
import { load as loadYaml } from "js-yaml";

/*
 * /settings.json — what the `settings` command shows. The values come from
 * settings.yml, and each summary is the comment after its top-level key, so
 * the file stays the one place to edit.
 */

export const data = {
  permalink: "/settings.json",
  eleventyExcludeFromCollections: true,
};

/* A value as lines of text: lists one item per line, maps one key per line. */
function show(v) {
  if (v === "" || v == null) return '""';
  if (Array.isArray(v)) return v.map((item) => (item && typeof item === "object" ? line(item) : String(item))).join("\n");
  if (typeof v === "object") return Object.entries(v).map(([k, x]) => `${k}: ${x}`).join("\n");
  return String(v);
}
const line = (o) => (o.label != null && o.url != null ? `${o.label} → ${o.url}` : Object.entries(o).map(([k, x]) => `${k}: ${x}`).join(", "));

export function render() {
  const raw = readFileSync("settings.yml", "utf8");
  const values = loadYaml(raw) || {};
  const notes = {};
  for (const l of raw.split("\n")) {
    const m = l.match(/^([A-Za-z]\w*):.*?\s#\s+(.+)$/);
    if (m) notes[m[1]] = m[2].trim();
  }
  return JSON.stringify(Object.entries(values).map(([key, v]) => ({ key, value: show(v), summary: notes[key] || "" })));
}
