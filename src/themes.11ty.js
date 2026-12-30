/*
 * /themes.json — what the `theme` command lists. Only the colors a
 * swatch needs; the full variables are already in /css/main.css.
 */
const SWATCH = ["bg", "fg", "red", "green", "yellow", "blue", "magenta", "cyan"];
const pick = (mode) => Object.fromEntries(SWATCH.map((k) => [k, mode[k]]));

export const data = {
  permalink: "/themes.json",
  eleventyExcludeFromCollections: true,
};

export function render({ themes }) {
  return JSON.stringify({
    groups: themes.groups.map((g) => ({
      label: g.label,
      themes: g.themes.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description || "",
        light: pick(t.light),
        dark: pick(t.dark),
      })),
    })),
  });
}
