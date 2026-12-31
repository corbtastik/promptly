/*
 * ASCII tables at build time, drawn the same way js/shell.js draws them for
 * `posts` and `tags`, so a page can show a table before the shell starts.
 *
 * groups: arrays of rows, with a rule between groups. A cell is [text, html]:
 * the text sets the width and the html is drawn. A null html means plain
 * text. opts.wrap lists the columns that wrap to fit opts.cols characters.
 */

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function wrapText(text, width) {
  if (text.includes("\n")) return text.split("\n").flatMap((t) => wrapText(t, width));
  const lines = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= width) cur += " " + word;
    else {
      lines.push(cur);
      cur = word;
    }
    while (cur.length > width) {
      lines.push(cur.slice(0, width));
      cur = cur.slice(width);
    }
  }
  lines.push(cur);
  return lines;
}

export function asciiTable(head, groups, { right = [], wrap = [], cols = 120 } = {}) {
  const rows = groups.flat();
  const longest = (t) => Math.max(...t.split("\n").map((l) => l.length));
  const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => longest(r[c][0]))));
  if (wrap.length) {
    const fixed = widths.reduce((n, w, c) => (wrap.includes(c) ? n : n + w), 0) + 3 * head.length + 1;
    const room = cols - fixed;
    const want = wrap.reduce((n, c) => n + widths[c], 0);
    if (want > room) for (const c of wrap) widths[c] = Math.max(head[c].length, 16, Math.floor((room * widths[c]) / want));
  }
  const rule = `<span class="muted">+${widths.map((w) => "-".repeat(w + 2)).join("+")}+</span>`;
  const bar = `<span class="muted">|</span>`;
  const cell = (text, html, c) => {
    const pad = " ".repeat(Math.max(0, widths[c] - text.length));
    return " " + (right.includes(c) ? pad + html : html + pad) + " ";
  };
  const draw = (r) => {
    const parts = r.map(([text, html], c) => (wrap.includes(c) ? wrapText(text, widths[c]).map((t) => [t, esc(t)]) : [[text, html ?? esc(text)]]));
    const height = Math.max(...parts.map((l) => l.length));
    const out = [];
    for (let i = 0; i < height; i++) out.push(bar + parts.map((l, c) => cell(...(l[i] || ["", ""]), c)).join(bar) + bar);
    return out;
  };
  const out = [rule, ...draw(head.map((h) => [h, `<b>${h}</b>`])), rule];
  for (const g of groups) out.push(...g.flatMap(draw), rule);
  return `<pre class="ascii-table">${out.join("\n")}</pre>`;
}

export { esc };
