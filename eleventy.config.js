import { readFileSync, statSync } from "node:fs";
import figlet from "figlet";
import { asciiTable, esc } from "./lib/ascii-table.js";
import { load as loadYaml } from "js-yaml";
import markdownItAnchor from "markdown-it-anchor";
import markdownItDeflist from "markdown-it-deflist";
import markdownItFootnote from "markdown-it-footnote";
import markdownItTaskLists from "markdown-it-task-lists";
import Prism from "prismjs";
import loadLanguages from "prismjs/components/index.js";

/* Languages available to fenced code blocks. Add more as needed:
   https://prismjs.com/#supported-languages */
loadLanguages([
  "markup", "css", "clike", "javascript", "typescript", "json", "yaml",
  "bash", "markdown", "diff", "git", "go", "rust", "python", "sql", "toml",
  "docker", "nginx",
]);

const escapeHtml = (str) =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Byte count the way `ls -lh` shows it: 812, 4.2K, 1.1M. */
export function humanSize(bytes) {
  if (bytes < 1024) return String(bytes);
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1).replace(/\.0$/, "") + "K";
  return (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "") + "M";
}

/** The build stamp: "Dec 31 2026 17:42 UTC". */
export function buildDate(date) {
  const d = new Date(date);
  const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()} ${hm} UTC`;
}

/** `ls -l` date column: "Dec 29  2026". Always UTC, so build and browser agree. */
export function lsDate(date) {
  const d = new Date(date);
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")}  ${d.getUTCFullYear()}`;
}

export default async function (eleventyConfig) {
  /* ---------------------------------------------------------------- *
   * S3 browser extension (extensions/s3): a read-only S3 proxy on the
   * dev server, so the shell can mount ~/s3. Off by default: it runs only
   * when settings.yml sets extensions.s3: true, on the dev server (never for
   * builds and deploys), and when .env names an endpoint, user and password.
   * ---------------------------------------------------------------- */
  if (process.env.ELEVENTY_RUN_MODE === "serve") {
    const enabled = loadYaml(readFileSync("settings.yml", "utf8"))?.extensions?.s3 === true;
    if (enabled) {
      try {
        process.loadEnvFile(".env");
      } catch {}
      const { s3Config, s3Middleware } = await import("./extensions/s3/middleware.ts");
      const s3 = s3Config();
      if (s3) {
        eleventyConfig.setServerOptions({ middleware: [s3Middleware(s3)] });
        console.log(`[promptly] S3 browser on: ${new URL(s3.endpoint).host}, mounted at ~/s3`);
      } else {
        console.log("[promptly] S3 browser is enabled, but .env needs S3_ENDPOINT, S3_USERNAME and S3_PASSWORD");
      }
    }
  }

  /* ---------------------------------------------------------------- *
   * Settings: settings.yml at the project root, seen by templates as `site`.
   * ---------------------------------------------------------------- */
  eleventyConfig.addGlobalData("site", () => loadYaml(readFileSync("settings.yml", "utf8")));
  /* The version comes from package.json; the date is when this build ran. */
  eleventyConfig.addGlobalData("build", () => ({
    version: JSON.parse(readFileSync("package.json", "utf8")).version,
    date: new Date(),
  }));
  eleventyConfig.addWatchTarget("settings.yml");

  /* ---------------------------------------------------------------- *
   * Markdown: fenced code is highlighted at build time, and wrapped so
   * the client can add a copy control.
   * ---------------------------------------------------------------- */
  eleventyConfig.amendLibrary("md", (md) => {
    md.set({ html: true, typographer: true, linkify: true });

    /* Definition lists, footnotes and task lists, as solo has them. */
    md.use(markdownItAnchor, { level: [2, 3, 4, 5, 6], tabIndex: false });
    md.use(markdownItDeflist);
    md.use(markdownItFootnote);
    md.use(markdownItTaskLists);

    /* Eleventy turns indented code blocks off (11ty issue #2438). Turn them
       back on; they render in the same frame as fenced blocks. */
    md.enable("code");

    /* Footnote refs as [1] in the text, the way a terminal would print them. */
    md.renderer.rules.footnote_caption = (tokens, idx) => {
      const n = Number(tokens[idx].meta.id + 1).toString();
      return tokens[idx].meta.subId > 0 ? `[${n}:${tokens[idx].meta.subId}]` : `[${n}]`;
    };

    /* Table headers are buttons for js/shell.js's column sort. */
    md.renderer.rules.th_open = (tokens, idx, options, env, self) => {
      tokens[idx].attrSet("tabindex", "0");
      tokens[idx].attrSet("aria-sort", "none");
      tokens[idx].attrSet("title", "Sort by this column");
      return self.renderToken(tokens, idx, options);
    };

    const frame = (content, info) => {
      const [lang = "", ...rest] = (info || "").trim().split(/\s+/);
      const grammar = lang && Prism.languages[lang];
      const body = grammar ? Prism.highlight(content, grammar, lang) : escapeHtml(content);
      const label = rest.join(" ") || lang || "text";
      return (
        `<figure class="code" data-lang="${escapeHtml(lang || "text")}">` +
        `<figcaption><span>${escapeHtml(label)}</span>` +
        `<button type="button" class="copy" aria-label="Copy code">[copy]</button></figcaption>` +
        `<pre class="language-${escapeHtml(lang || "text")}"><code>${body}</code></pre>` +
        `</figure>\n`
      );
    };
    md.renderer.rules.fence = (tokens, idx) => frame(tokens[idx].content, tokens[idx].info);
    md.renderer.rules.code_block = (tokens, idx) => frame(tokens[idx].content, "");

    /* External links open in a new tab, so the terminal session survives. */
    const defaultLinkOpen =
      md.renderer.rules.link_open ||
      ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
      const href = tokens[idx].attrGet("href") || "";
      if (/^https?:\/\//.test(href)) {
        tokens[idx].attrSet("target", "_blank");
        tokens[idx].attrSet("rel", "noopener");
      }
      return defaultLinkOpen(tokens, idx, options, env, self);
    };
  });

  /* Gallery data is YAML, the same ig-*.yml files solo and yolo-11ty use. */
  eleventyConfig.addDataExtension("yml,yaml", (contents) => loadYaml(contents));

  /* ---------------------------------------------------------------- *
   * Image grid — solo's `imageGrid` shortcode, same arguments and data:
   *   {% imageGrid %}                  src/_data/ig-images.yml, 4 columns
   *   {% imageGrid "ig-camping", 2 %}  another file, 2 columns
   *
   * Thumbnails fill columns top to bottom, like solo's. Each one is a
   * link to the full image, so it works with JavaScript off. With it on,
   * js/shell.js opens a viewer in place: caption, arrows, ←/→ and Esc.
   * Markup is scoped to the <figure>, so the same post can be `cat`ed
   * into the scrollback more than once.
   * ---------------------------------------------------------------- */
  eleventyConfig.addShortcode("imageGrid", function (name, columns) {
    name = name || "ig-images";
    columns = Math.max(1, parseInt(columns, 10) || 4);
    const images = (this.ctx && this.ctx[name]) || [];
    if (!images.length) return "";

    /* ceil, so a remainder lands in the last columns instead of vanishing */
    const perCol = Math.ceil(images.length / columns);
    let cols = "";
    for (let c = 0; c < columns; c++) {
      let col = "";
      for (let r = 0; r < perCol; r++) {
        const i = c * perCol + r;
        const image = images[i];
        if (!image) continue;
        col +=
          `<a class="ig-thumb" href="${escapeHtml(image.src)}" target="_blank" rel="noopener" data-ig-action="open" data-index="${i}">` +
          `<img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.description || "")}" loading="lazy"></a>`;
      }
      cols += `<div class="ig-col">${col}</div>`;
    }

    return (
      `<figure class="ig" data-ig="${escapeHtml(name)}">` +
      `<figcaption><span>~/images/${escapeHtml(name)} · ${images.length} photo${images.length === 1 ? "" : "s"}</span>` +
      `<span class="ig-hint">click to open · ←/→ · esc</span></figcaption>` +
      `<div class="ig-grid">${cols}</div>` +
      `<div class="ig-view" hidden tabindex="-1" aria-label="${escapeHtml(name)} viewer">` +
      `<div class="ig-stage">` +
      `<img class="ig-full" alt="" data-ig-action="close">` +
      `<button type="button" class="ig-nav ig-prev" data-ig-action="prev" aria-label="Previous image">&#10094;</button>` +
      `<button type="button" class="ig-nav ig-next" data-ig-action="next" aria-label="Next image">&#10095;</button>` +
      `</div>` +
      `<p class="ig-caption"><span class="ig-count"></span> <span class="ig-text"></span></p>` +
      `</div></figure>\n`
    );
  });

  /* ---------------------------------------------------------------- *
   * Video — solo's `video` shortcode: embeds from src/_data/videos.yml,
   * or another file: {% video "talks" %}
   * ---------------------------------------------------------------- */
  /* ---------------------------------------------------------------- *
   * PDFs: {% pdf "guide.pdf" %} shows src/static/files/guide.pdf in place.
   * js/shell.js draws the pages with PDF.js. With JavaScript off it is a
   * plain link, and the browser opens the file itself. A full URL works
   * too, if its server allows cross-origin requests.
   * ---------------------------------------------------------------- */
  eleventyConfig.addShortcode("pdf", function (file) {
    const remote = /^https?:\/\//.test(file);
    const src = remote ? file : "/files/" + String(file).replace(/^\/?(files\/)?/, "");
    const label = remote ? file.split("/").pop() : "~" + src;
    let size = "";
    if (!remote) {
      try {
        size = " · " + humanSize(statSync("src/static" + src).size);
      } catch {
        throw new Error(`pdf shortcode: no such file: src/static${src}`);
      }
    }
    return (
      `<figure class="pdf" data-src="${escapeHtml(src)}">` +
      `<figcaption><span class="pdf-name">${escapeHtml(label)}</span><span class="pdf-info">PDF${size}</span>` +
      `<span class="pdf-tools"><a href="${escapeHtml(src)}" download>[download]</a></span></figcaption>` +
      `<div class="pdf-pages"><p class="pdf-status"><a href="${escapeHtml(src)}">Open ${escapeHtml(label.split("/").pop())}</a></p></div></figure>`
    );
  });

  eleventyConfig.addShortcode("video", function (name) {
    const videos = (this.ctx && this.ctx[name || "videos"]) || [];
    return videos
      .map((v) => {
        const d = escapeHtml(v.description || "");
        return (
          `<figure class="video-embed"><iframe src="${escapeHtml(v.src)}" title="${d}" loading="lazy" allowfullscreen></iframe>` +
          (d ? `<figcaption>${d}</figcaption>` : "") +
          `</figure>`
        );
      })
      .join("\n");
  });

  /* ---------------------------------------------------------------- *
   * Filters
   * ---------------------------------------------------------------- */
  eleventyConfig.addFilter("figlet", (text, font = "ANSI Shadow") =>
    figlet.textSync(String(text), { font }).replace(/\s+$/gm, "").replace(/\n+$/, ""),
  );
  eleventyConfig.addFilter("widest", (text) => Math.max(...String(text).split("\n").map((l) => [...l].length)));
  eleventyConfig.addFilter("lsDate", lsDate);
  /* What `posts` prints, drawn at build time for the home page. The shell
     redraws it to fit the screen once it starts. */
  eleventyConfig.addFilter("postsTable", (posts) => {
    if (!posts.length) return '<p class="muted">No posts yet.</p>';
    const rows = posts.map((p) => {
      const title = p.data.title || p.data.fsPath.split("/").pop();
      return [
        [title, `<a class="name f-md" href="${esc(p.url)}" data-path="${esc(p.data.fsPath)}">${esc(title)}</a>`],
        [p.data.description || "", null],
        [lsDate(p.date), `<span class="muted">${lsDate(p.date)}</span>`],
      ];
    });
    return asciiTable(["TITLE", "SUMMARY", "DATE"], [rows], { wrap: [1], cols: 120 }) +
      `<p class="muted">${posts.length} post${posts.length === 1 ? "" : "s"}.</p>`;
  });
  /* What `tags` prints, drawn at build time for the tags page. */
  eleventyConfig.addFilter("tagsTable", (tagList, collections) => {
    const slug = eleventyConfig.getFilter("slugify");
    const dirs = tagList.map((t) => ({ tag: slug(t), items: collections[t] || [] })).sort((a, b) => a.tag.localeCompare(b.tag));
    if (!dirs.length) return '<p class="muted">No tags yet.</p>';
    const groups = dirs.map(({ tag, items }) => {
      const files = [...items].sort((a, b) => b.date - a.date);
      return files.map((p, i) => {
        const name = p.data.fsPath.split("/").pop();
        return [
          i ? ["", ""] : [tag, `<a class="name f-dir" href="/tags/${esc(tag)}/" data-path="~/tags/${esc(tag)}">${esc(tag)}</a>`],
          i ? ["", ""] : [String(files.length), String(files.length)],
          [name, `<a class="name f-md" href="${esc(p.url)}" data-path="${esc(p.data.fsPath)}">${esc(name)}</a>`],
          [lsDate(p.date), `<span class="muted">${lsDate(p.date)}</span>`],
          [p.data.title || "", esc(p.data.title || "")],
        ];
      });
    });
    const files = new Set(groups.flat().map((r) => r[2][0]));
    return asciiTable(["TAG", "#", "FILE", "DATE", "TITLE"], groups, { right: [1] }) +
      `<p class="muted">${dirs.length} tag${dirs.length === 1 ? "" : "s"}, ${files.size} file${files.size === 1 ? "" : "s"}.</p>`;
  });
  eleventyConfig.addFilter("humanSize", humanSize);
  eleventyConfig.addFilter("loginDate", (d) => {
    const x = new Date(d);
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][x.getUTCDay()];
    return `${day} ${MONTHS[x.getUTCMonth()]} ${String(x.getUTCDate()).padStart(2, " ")} ${x.toISOString().slice(11, 19)}`;
  });
  eleventyConfig.addFilter("isoDate", (d) => new Date(d).toISOString());
  eleventyConfig.addFilter("buildDate", buildDate);
  eleventyConfig.addFilter("ymd", (d) => new Date(d).toISOString().slice(0, 10));
  eleventyConfig.addFilter("basename", (p) => String(p).split("/").pop());
  eleventyConfig.addFilter("dirname", (p) => String(p).split("/").slice(0, -1).join("/") || "~");
  eleventyConfig.addFilter("userTags", (tags = []) => tags.filter((t) => t !== "posts" && t !== "all"));
  eleventyConfig.addFilter("pluck", (items = [], key) => items.map((i) => i[key]));
  eleventyConfig.addFilter("json", (v) => JSON.stringify(v));
  eleventyConfig.addFilter("byDateDesc", (items) => [...items].sort((a, b) => b.date - a.date));

  /* ---------------------------------------------------------------- *
   * Collections
   * ---------------------------------------------------------------- */
  eleventyConfig.addCollection("tagList", (api) => {
    const tags = new Set();
    for (const item of api.getFilteredByTag("posts")) {
      for (const t of item.data.tags || []) if (t !== "posts") tags.add(t);
    }
    return [...tags].sort();
  });

  /* ---------------------------------------------------------------- *
   * Build
   * ---------------------------------------------------------------- */
  eleventyConfig.addWatchTarget("src/_includes/css/");
  eleventyConfig.addPassthroughCopy({ "src/static": "." });
  eleventyConfig.addPassthroughCopy("src/js");
  /* PDF.js, loaded by the shell only when a PDF is shown. */
  eleventyConfig.addPassthroughCopy({
    "node_modules/pdfjs-dist/build/pdf.min.mjs": "vendor/pdfjs/pdf.min.mjs",
    "node_modules/pdfjs-dist/build/pdf.worker.min.mjs": "vendor/pdfjs/pdf.worker.min.mjs",
    "node_modules/pdfjs-dist/cmaps": "vendor/pdfjs/cmaps",
    "node_modules/pdfjs-dist/standard_fonts": "vendor/pdfjs/standard_fonts",
    "node_modules/pdfjs-dist/wasm": "vendor/pdfjs/wasm",
    "node_modules/pdfjs-dist/LICENSE": "vendor/pdfjs/LICENSE",
  });

  return {
    dir: { input: "src", output: "_site", includes: "_includes", data: "_data" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk", "html", "11ty.js"],
  };
}
