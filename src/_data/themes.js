import { readFileSync } from "node:fs";

/*
 * Every color theme, in one shape the terminal understands.
 *
 *   terminalThemes.json  profiles written for the terminal, both modes
 *   palettes.json        solo's 67 palettes, copied verbatim from
 *                        github.com/corbtastik/solo
 *   SOLO (below)         solo's own base theme
 *
 * solo palettes have 12 tokens (bg, text, heading, link, primary, surface,
 * border and five syntax colors). toTerminal() maps them onto the
 * terminal's slots: the prompt, ls colors, markdown and syntax.
 *
 * Each theme comes out as { id, name, group, description, light, dark },
 * where light and dark carry every --variable main.css sets.
 */

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));

/* solo's base theme, from solo/src/_data/solo.js */
const SOLO = {
  id: "solo",
  name: "Solo",
  light: {
    bg: "#ffffff", text: "#333333", heading: "#111111", link: "#0074d9", primary: "#0074d9",
    surface: "#eeeeee", border: "#cccccc",
    shKeyword: "#006699", shString: "#cc3300", shFunction: "#cc00ff", shVariable: "#003333", shComment: "#999999",
  },
  dark: {
    bg: "#111111", text: "#d6d6d6", heading: "#ffffff", link: "#7fdbff", primary: "#7fdbff",
    surface: "#1e1e1e", border: "#3d3d3d",
    shKeyword: "#6cb6e0", shString: "#f08a62", shFunction: "#e07ffa", shVariable: "#86cfcf", shComment: "#8a8a8a",
  },
};

/* ---------- color helpers ---------- */

const rgb = (hex) => {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
/** `a` blended toward `b`; weight is how much of `a` stays. */
const mix = (a, b, weight) => {
  const x = rgb(a);
  const y = rgb(b);
  return toHex(x.map((v, i) => v * weight + y[i] * (1 - weight)));
};
const alpha = (hex, a) => `rgba(${rgb(hex).join(", ")}, ${a})`;

/* ---------- shapes ---------- */

/** A solo palette mode -> terminal variables. */
function toTerminal(p) {
  return {
    bg: p.bg,
    fg: p.text,
    muted: mix(p.text, p.bg, 0.6),
    bright: p.heading,
    red: p.shKeyword,
    green: p.shString,
    yellow: p.shVariable,
    blue: p.shFunction,
    magenta: p.primary,
    cyan: p.link,
    cursor: p.primary,
    selection: alpha(p.primary, 0.3),
    raised: p.surface,
    border: p.border,
    shKeyword: p.shKeyword,
    shString: p.shString,
    shFunction: p.shFunction,
    shVariable: p.shVariable,
    shComment: p.shComment,
  };
}

/** Terminal profiles name ANSI colors; derive the syntax and border slots. */
function fillTerminal(t) {
  return {
    border: mix(t.muted, t.bg, 0.55),
    shKeyword: t.magenta,
    shString: t.green,
    shFunction: t.blue,
    shVariable: t.red,
    shComment: t.muted,
    ...t,
  };
}

const terminal = read("./terminalThemes.json");
const palettes = read("./palettes.json");

const groups = [
  {
    label: terminal.label,
    themes: terminal.themes.map((t) => ({ ...t, light: fillTerminal(t.light), dark: fillTerminal(t.dark) })),
  },
  {
    label: "Solo",
    themes: [{ ...SOLO, description: "solo's own colors", light: toTerminal(SOLO.light), dark: toTerminal(SOLO.dark) }],
  },
  ...palettes.groups.map((g) => ({
    label: g.label,
    themes: g.themes.map((t) => ({ id: t.id, name: t.name, light: toTerminal(t.light), dark: toTerminal(t.dark) })),
  })),
];

const list = groups.flatMap((g) => g.themes.map((t) => ({ ...t, group: g.label })));
const byId = Object.fromEntries(list.map((t) => [t.id, t]));

/* Variable names, in CSS order. */
const KEYS = [
  "bg", "fg", "muted", "bright", "red", "green", "yellow", "blue", "magenta", "cyan",
  "cursor", "selection", "raised", "border",
  "shKeyword", "shString", "shFunction", "shVariable", "shComment",
];
const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const decls = (mode) => KEYS.map((k) => `--${kebab(k)}:${mode[k]}`).join(";");

export default { groups, list, byId, decls, count: list.length };
