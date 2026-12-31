/*
 * promptly — the live prompt.
 *
 * Every page is complete static HTML: a scrollback with one command and its
 * output. This script makes the prompt at the bottom work. It loads the
 * virtual filesystem from /fs.json, runs commands against it, and appends
 * their output to the scrollback. `cat` fetches the real page for a file,
 * lifts out its output, and moves the address bar there, so every post keeps
 * a URL you can share or reload.
 */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const CFG = JSON.parse($("shell-config").textContent);
  const shellName = () => [CFG.shell, CFG.shellVersion].filter(Boolean).join(" ");
  /* The focused pane. A split window has two panes, each a whole shell
     with its own screen, scrollback, prompt and folder; these point at the
     one that has focus. */
  let screen = $("screen");
  let session = $("session");
  let live = $("live");
  let input = $("cmd");
  let view = $("view");
  const panesEl = $("panes");
  const tabs = $("tabs");
  if (!screen || !live || !input) return;

  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem("shell:" + key);
        return v === null ? fallback : v;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem("shell:" + key, value);
      } catch {}
    },
  };

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const finePointer = matchMedia("(pointer: fine)").matches;
  const started = Date.now();

  /* The title bar clock: "Thu Dec 31 · 9:58 AM", ticking on the minute. */
  (function clock() {
    const el = document.getElementById("clock");
    if (!el) return;
    const tick = () => {
      const now = new Date();
      const day = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "");
      const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      el.innerHTML = `<span class="clock-day">${day} · </span>${time}`;
      el.dateTime = now.toISOString();
      setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
    };
    tick();
  })();

  let cwd = live.dataset.cwd || "~";
  let oldCwd = cwd;
  let busy = false;

  /* ================================================================ *
   * The virtual filesystem
   * ================================================================ */

  const FS = { nodes: new Map(), byUrl: new Map(), loaded: false };

  const dirOf = (p) => {
    const i = p.lastIndexOf("/");
    return i <= 0 ? "~" : p.slice(0, i);
  };
  const baseOf = (p) => (p === "~" ? "~" : p.slice(p.lastIndexOf("/") + 1));

  FS.ready = fetch("/fs.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((data) => {
      for (const e of data.entries) {
        e.date = new Date(e.date);
        e.children = [];
        FS.nodes.set(e.path, e);
        if (e.url && e.type !== "link") FS.byUrl.set(e.url, e);
      }
      for (const e of FS.nodes.values()) {
        if (e.path === "~") continue;
        const parent = FS.nodes.get(dirOf(e.path));
        if (parent) parent.children.push(e);
      }
      FS.loaded = true;
    })
    .catch(() => {});

  /* ================================================================ *
   * S3 browser extension (extensions/s3)
   *
   * When the dev server runs the S3 proxy, ~/s3 holds the buckets its
   * user can see. Folders load on first use: before a command runs, every
   * ~/s3 path it names is listed, so the commands below stay synchronous.
   * On the static site /api/s3/status is a 404 and none of this appears.
   * ================================================================ */

  const S3 = { on: false, endpoint: "", user: "" };
  const S3_ROOT = "~/s3";
  const S3_TEXT_MAX = 256 * 1024;
  const S3_IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
  const S3_BINARY = /\.(pdf|zip|gz|tgz|tar|bz2|xz|zst|7z|parquet|avro|orc|arrow|feather|npy|bin|exe|dmg|iso|img|mkv|avi|mp3|wav|flac|ogg|m4a|woff2?|ttf|otf|so|dylib|dll|class|jar|pyc|db|sqlite|xlsx?|docx?|pptx?|key|numbers|pages)$/i;
  const isS3 = (p) => S3.on && !!p && (p === S3_ROOT || p.startsWith(S3_ROOT + "/"));
  const s3Rel = (p) => (p === S3_ROOT ? "" : p.slice(S3_ROOT.length + 1));
  const s3Url = (rel, extra = "") => `/api/s3/get?path=${encodeURIComponent(rel)}${extra}`;

  function addNode(e) {
    e.children = [];
    FS.nodes.set(e.path, e);
    const parent = FS.nodes.get(dirOf(e.path));
    if (parent && !parent.children.includes(e)) parent.children.push(e);
    return e;
  }

  S3.ready = FS.ready.then(async () => {
    try {
      const r = await fetch("/api/s3/status");
      if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) return;
      const st = await r.json();
      if (!st.ok || !FS.loaded) return;
      Object.assign(S3, { on: true, endpoint: st.endpoint, user: st.user });
      addNode({ path: S3_ROOT, type: "dir", date: new Date(), s3: true });
    } catch {}
  });

  /** List one ~/s3 folder into the filesystem, once. */
  function s3Load(node) {
    if (!node.loading) {
      node.loading = (async () => {
        const r = await fetch(`/api/s3/ls?path=${encodeURIComponent(s3Rel(node.path))}`);
        const body = await r.json().catch(() => ({}));
        if (!r.ok) {
          node.denied = body.message || "Input/output error";
          return;
        }
        for (const d of body.dirs || []) {
          if (!FS.nodes.has(`${node.path}/${d.name}`)) addNode({ path: `${node.path}/${d.name}`, type: "dir", date: d.date ? new Date(d.date) : node.date, s3: true });
        }
        for (const o of body.files || []) {
          const path = `${node.path}/${o.name}`;
          if (FS.nodes.has(path)) continue;
          const rel = s3Rel(path);
          const e = { path, type: "file", size: o.size, date: o.date ? new Date(o.date) : node.date, url: s3Url(rel), s3: true };
          if (S3_IMAGE.test(o.name)) e.image = e.url;
          else if (/\.pdf$/i.test(o.name)) e.pdf = true;
          else if (VIDEO_EXT.test(o.name)) Object.assign(e, { video: true, title: videoTitle(o.name) });
          else if (S3_BINARY.test(o.name)) e.binary = true;
          else Object.assign(e, { fetchText: true, textUrl: s3Url(rel, `&max=${S3_TEXT_MAX}`) });
          addNode(e);
        }
        node.truncated = !!body.truncated;
      })().catch(() => {
        node.loading = null; // a network error: try again next time
        node.denied = "Input/output error";
      });
    }
    return node.loading;
  }

  /** List every ~/s3 folder on the way to `path`, and `path` itself. */
  async function s3Ensure(path) {
    if (!isS3(path)) return;
    let node = FS.nodes.get(S3_ROOT);
    await s3Load(node);
    for (const part of s3Rel(path).split("/").filter(Boolean)) {
      if (node.denied) return;
      node = FS.nodes.get(`${node.path}/${part}`);
      if (!node || node.type !== "dir") return;
      await s3Load(node);
    }
  }

  /** Before a command runs: load the ~/s3 folders its arguments name. */
  async function s3Prepare(args) {
    if (!S3.on) return;
    const paths = [cwd, ...args.filter((a) => a && !a.startsWith("-")).map((a) => resolve(a === "-" ? oldCwd : a))];
    for (const p of paths) await s3Ensure(p);
  }

  /**
   * Resolve a path typed at the prompt to a virtual path ("~/posts/x.md").
   * Returns null for anything outside the home directory.
   */
  function resolve(arg, from = cwd) {
    if (arg == null || arg === "") return from;
    let p = String(arg);
    if (p === CFG.home || p.startsWith(CFG.home + "/")) p = "~" + p.slice(CFG.home.length);
    if (p.startsWith("/")) return null;
    let stack;
    let parts;
    if (p === "~" || p.startsWith("~/")) {
      stack = [];
      parts = p.split("/").slice(1);
    } else {
      stack = from === "~" ? [] : from.split("/").slice(1);
      parts = p.split("/");
    }
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!stack.length) return null;
        stack.pop();
      } else {
        stack.push(part);
      }
    }
    return ["~", ...stack].join("/");
  }

  /** The shortest way to name `target` from `from`, for generated commands. */
  function rel(target, from = cwd) {
    if (target === from) return ".";
    if (target === "~") return "~";
    const prefix = from === "~" ? "~/" : from + "/";
    if (target.startsWith(prefix)) return target.slice(prefix.length);
    if (dirOf(from) !== "~" && target.startsWith(dirOf(from) + "/")) return "../" + target.slice(dirOf(from).length + 1);
    return target;
  }

  const lookup = (path) => (path ? FS.nodes.get(path) : undefined);
  const follow = (node) => (node && node.type === "link" ? FS.nodes.get(node.target) : node);
  const isHidden = (node) => baseOf(node.path).startsWith(".");

  const fullPath = (p) => (p === "~" ? CFG.home : CFG.home + p.slice(1));

  /** Expand * and ? in path arguments against the virtual filesystem. */
  function glob(args) {
    const out = [];
    for (const arg of args) {
      if (!/[*?]/.test(arg) || arg.startsWith("-")) {
        out.push(arg);
        continue;
      }
      const slash = arg.lastIndexOf("/");
      const dirPart = slash >= 0 ? arg.slice(0, slash + 1) : "";
      const pattern = arg.slice(slash + 1);
      const dir = lookup(resolve(dirPart || ".", cwd));
      const re = new RegExp("^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
      const hits = dir && dir.type === "dir"
        ? dir.children.filter((c) => re.test(baseOf(c.path)) && (pattern.startsWith(".") || !isHidden(c))).map((c) => dirPart + baseOf(c.path)).sort()
        : [];
      if (hits.length) out.push(...hits);
      else out.push(arg);
    }
    return out;
  }

  /* ================================================================ *
   * Formatting
   * ================================================================ */

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const lsDate = (d) => `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")}  ${d.getUTCFullYear()}`;
  const humanSize = (b) =>
    b < 1024 ? String(b) : b < 1048576 ? (b / 1024).toFixed(1).replace(/\.0$/, "") + "K" : (b / 1048576).toFixed(1).replace(/\.0$/, "") + "M";

  function nameClass(node) {
    if (node.type === "dir") return "f-dir";
    if (node.type === "link") return "f-link";
    if (isHidden(node)) return "f-dot";
    if (node.path.endsWith(".xml")) return "f-xml";
    if (node.image) return "f-img";
    if (node.video) return "f-vid";
    return "f-md";
  }

  /** A clickable name: dirs get a trailing slash, links click through to their target. */
  function nameLink(node, label) {
    const target = follow(node) || node;
    const text = label ?? baseOf(node.path) + (node.type === "dir" ? "/" : "");
    const href = target.url || "#";
    return `<a class="name ${nameClass(node)}" href="${esc(href)}" data-path="${esc(target.path)}">${esc(text)}</a>`;
  }

  function lsRow(node, label) {
    let note = "";
    if (node.type === "link") {
      const t = follow(node);
      note = `<span class="arrow">-&gt; ${esc(node.rel)}</span> ${esc((t && t.title) || "")}`;
    } else if (node.type !== "dir") {
      note = esc(node.title || "");
    }
    return (
      `<div class="row"><span class="dt">${lsDate(node.date)}</span>` +
      `${nameLink(node, label)}<span class="note">${note}</span></div>`
    );
  }

  function promptHtml(dir) {
    return (
      `<span class="ps"><span class="ps-u">${esc(CFG.user)}</span><span class="ps-at">@</span>` +
      `<span class="ps-h">${esc(CFG.host)}</span><span class="ps-c">:</span>` +
      `<span class="ps-p">${esc(dir)}</span><span class="ps-pipe">|</span><span class="ps-ar">⇒</span></span>`
    );
  }

  const SWATCH = ["bg", "red", "green", "yellow", "blue", "magenta", "cyan", "fg"];

  /** Color chips for a theme's colors, or a snapshot of the live theme when given none. */
  /** The banner, as the home page draws it: a blurred glow layer under the crisp art. */
  function bannerHtml() {
    const art = esc(CFG.banner || "");
    const w = Math.max(1, ...(CFG.banner || "").split("\n").map((l) => [...l].length));
    return (
      `<div class="bx-wrap" style="--w:${w}"><div class="bx bx-${esc(CFG.bannerEffect || "none")}" role="img" aria-label="${esc(CFG.title)}">` +
      `<pre class="bx-glow" aria-hidden="true">${art}</pre><pre class="bx-art" aria-hidden="true">${art}</pre></div></div>`
    );
  }

  function swatches(colors) {
    if (!colors) {
      const css = getComputedStyle(document.documentElement);
      colors = Object.fromEntries(SWATCH.map((k) => [k, css.getPropertyValue("--" + k).trim()]));
    }
    return `<span class="swatches" aria-hidden="true">${SWATCH.map((k) => `<i style="background:${esc(colors[k])}"></i>`).join("")}</span>`;
  }

  const loginDate = (d) =>
    `${d.toLocaleDateString("en-US", { weekday: "short" })} ${d.toLocaleDateString("en-US", { month: "short" })} ` +
    `${String(d.getDate()).padStart(2, " ")} ${d.toTimeString().slice(0, 8)}`;

  function duration(ms) {
    const m = Math.floor(ms / 60000);
    if (m < 1) return `${Math.floor(ms / 1000)} secs`;
    if (m < 60) return `${m} min${m === 1 ? "" : "s"}`;
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, "0")}`;
  }

  /* ================================================================ *
   * The scrollback
   * ================================================================ */

  function newBlock(line, dir = cwd) {
    const section = document.createElement("section");
    section.className = "cmd";
    section.innerHTML = `<div class="line">${promptHtml(dir)} <span class="typed">${esc(line)}</span></div><div class="output"></div>`;
    session.appendChild(section);
    return section.lastElementChild;
  }

  function settle(block) {
    if (!block || !block.isConnected) {
      screen.scrollTop = 0;
      return;
    }
    const room = screen.clientHeight - live.offsetHeight - 24;
    if (block.offsetHeight > room) block.scrollIntoView({ block: "start" });
    else screen.scrollTop = screen.scrollHeight;
  }

  function setBusy(on) {
    busy = on;
    live.hidden = on;
    if (!on) {
      render();
      if (finePointer || document.activeElement === input) input.focus({ preventScroll: true });
    }
  }

  /* ================================================================ *
   * Fetching pages
   * ================================================================ */

  const pages = new Map();

  /* ---------- PDFs: drawn in place with PDF.js ----------
     `cat guide.pdf`, `open guide.pdf` and the {% pdf %} shortcode all make a
     figure.pdf. A MutationObserver on the scrollback mounts each one. PDF.js
     loads the first time a PDF shows, and each page draws as it scrolls in. */

  const PDFJS = "/vendor/pdfjs/";
  const PDF_ZOOM = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];
  let pdfjsLib = null;
  const pdfs = new WeakMap();

  function loadPdfjs() {
    if (!pdfjsLib) {
      pdfjsLib = import(PDFJS + "pdf.min.mjs")
        .then((lib) => {
          lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs";
          return lib;
        })
        .catch((e) => {
          pdfjsLib = null;
          throw e;
        });
    }
    return pdfjsLib;
  }

  /** The viewer's markup. eleventy.config.js's pdf shortcode writes the same. */
  function pdfFigure(src, label, { size = 0, download = src } = {}) {
    return (
      `<figure class="pdf" data-src="${esc(src)}">` +
      `<figcaption><span class="pdf-name">${esc(label)}</span><span class="pdf-info">PDF${size ? " · " + humanSize(size) : ""}</span>` +
      `<span class="pdf-tools"><a href="${esc(download)}" download>[download]</a></span></figcaption>` +
      `<div class="pdf-pages"><p class="pdf-status"><a href="${esc(src)}">Open ${esc(label.split("/").pop())}</a></p></div></figure>`
    );
  }

  async function mountPdf(fig) {
    if (fig.dataset.ready) return;
    fig.dataset.ready = "1";
    const pages = fig.querySelector(".pdf-pages");
    const info = fig.querySelector(".pdf-info");
    const tools = fig.querySelector(".pdf-tools");
    pages.tabIndex = 0;
    pages.innerHTML = '<p class="pdf-status">Loading PDF…</p>';
    try {
      const lib = await loadPdfjs();
      const doc = await lib.getDocument({
        url: fig.dataset.src,
        cMapUrl: PDFJS + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: PDFJS + "standard_fonts/",
        wasmUrl: PDFJS + "wasm/",
      }).promise;
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      const state = { doc, zoom: 3, visible: new Set(), slots: [] };
      pdfs.set(fig, state);
      pages.innerHTML = "";
      for (let n = 1; n <= doc.numPages; n++) {
        const slot = document.createElement("div");
        slot.className = "pdf-page";
        slot.dataset.page = `${n} / ${doc.numPages}`;
        slot.style.aspectRatio = `${first.width} / ${first.height}`;
        slot.n = n;
        pages.appendChild(slot);
        state.slots.push(slot);
      }
      info.textContent = `${info.textContent} · ${doc.numPages} page${doc.numPages === 1 ? "" : "s"}`;
      tools.insertAdjacentHTML(
        "afterbegin",
        '<button type="button" data-pdf="out" aria-label="Zoom out">[−]</button>' +
          '<span class="pdf-zoom">100%</span>' +
          '<button type="button" data-pdf="in" aria-label="Zoom in">[+]</button>',
      );
      state.observer = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (en.isIntersecting) {
              state.visible.add(en.target);
              drawPage(state, en.target);
            } else state.visible.delete(en.target);
          }
        },
        { root: pages, rootMargin: "300px 0px" },
      );
      state.slots.forEach((slot) => state.observer.observe(slot));
    } catch (e) {
      pages.innerHTML = `<p class="pdf-status err">Couldn't open this PDF (${esc(e.message || e)}). <a href="${esc(fig.dataset.src)}" target="_blank" rel="noopener">Open it in a tab</a>.</p>`;
    }
  }

  async function drawPage(state, slot) {
    const width = Math.round(slot.clientWidth);
    if (!width || slot.drawn === width) return;
    slot.drawn = width;
    if (slot.task) slot.task.cancel();
    try {
      const page = await state.doc.getPage(slot.n);
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      slot.style.aspectRatio = `${base.width} / ${base.height}`;
      slot.task = page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport });
      await slot.task.promise;
      slot.task = null;
      slot.replaceChildren(canvas);
    } catch (e) {
      if (e && e.name === "RenderingCancelledException") return;
      slot.drawn = 0;
    }
  }

  function zoomPdf(fig, dir) {
    const state = pdfs.get(fig);
    if (!state) return;
    state.zoom = Math.max(0, Math.min(PDF_ZOOM.length - 1, state.zoom + dir));
    const z = PDF_ZOOM[state.zoom];
    fig.querySelector(".pdf-zoom").textContent = `${Math.round(z * 100)}%`;
    state.slots.forEach((slot) => (slot.style.width = `${z * 100}%`));
    state.visible.forEach((slot) => drawPage(state, slot));
  }

  const paneObserver = new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches("figure.pdf")) mountPdf(n);
        n.querySelectorAll("figure.pdf").forEach(mountPdf);
        if (n.matches(".vlib")) mountLibrary(n);
        n.querySelectorAll(".vlib").forEach(mountLibrary);
        if (n.matches(".vplayer")) mountPlayer(n);
        n.querySelectorAll(".vplayer").forEach(mountPlayer);
      }
  });
  paneObserver.observe(session, { childList: true, subtree: true });

  /* ================================================================ *
   * Videos: a library and a player, after playful
   *
   * `play [folder]` shows a folder's videos as a grid: thumbnails, a hover
   * preview, filter, sort, card size and "continue watching". `play clip.mp4`
   * (or cat/open) shows the player: seek bar with frame preview, resume,
   * speed, volume, picture-in-picture, fullscreen and download. It works for
   * ~/videos (src/static/videos) and any ~/s3 folder. The browser makes the
   * thumbnails itself, so there's no ffmpeg step and nothing to build.
   * ================================================================ */

  const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv)$/i;
  const VIDEO_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const pad2 = (n) => String(n).padStart(2, "0");
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) s = 0;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    return h ? `${h}:${pad2(m)}:${pad2(sec)}` : `${m}:${pad2(sec)}`;
  }
  const videoTitle = (name) => {
    const t = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  const jget = (key, fallback) => {
    try {
      return JSON.parse(store.get(key, "null")) ?? fallback;
    } catch {
      return fallback;
    }
  };

  /* Where you stopped in each video, by URL: { pos, dur, at, done }. */
  const watch = jget("watch", {});
  function saveWatch(key, pos, dur, done = false) {
    watch[key] = { pos: done ? 0 : pos, dur, at: Date.now(), done };
    const keys = Object.keys(watch);
    if (keys.length > 300) keys.sort((a, b) => watch[a].at - watch[b].at).slice(0, keys.length - 300).forEach((k) => delete watch[k]);
    store.set("watch", JSON.stringify(watch));
  }
  const thumbOf = (key) => store.get("vthumb:" + key, "");
  const durOf = (key) => Number(store.get("vdur:" + key, "")) || (watch[key] && watch[key].dur) || 0;

  function videoInfo(node) {
    const name = baseOf(node.path);
    return {
      node,
      key: node.url,
      url: node.url,
      name,
      title: node.title || videoTitle(name),
      description: node.description || "",
      size: node.size || 0,
      date: node.date,
      download: node.s3 ? s3Url(s3Rel(node.path), "&download=1") : node.url,
    };
  }
  const videosIn = (dir) => (dir.children || []).filter((c) => c.video).map(videoInfo);

  /* ---------- thumbnails: a frame from 10% in, drawn by the browser ---------- */

  const thumbJobs = [];
  const thumbBusy = new Set();
  let thumbRunning = 0;

  function grabThumb(url) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      const finish = (fn, x) => {
        clearTimeout(timer);
        v.removeAttribute("src");
        v.load();
        fn(x);
      };
      const timer = setTimeout(() => finish(reject, new Error("timed out")), 20000);
      v.addEventListener("loadedmetadata", () => {
        v.currentTime = Math.min(Math.max(v.duration * 0.1, 0.5), Math.max(v.duration - 0.1, 0));
      }, { once: true });
      v.addEventListener("seeked", () => {
        const c = document.createElement("canvas");
        c.width = 320;
        c.height = Math.round((320 * v.videoHeight) / (v.videoWidth || 16)) || 180;
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        finish(resolve, { thumb: c.toDataURL("image/jpeg", 0.72), dur: v.duration });
      }, { once: true });
      v.addEventListener("error", () => finish(reject, new Error("can't decode")), { once: true });
      v.src = url;
    });
  }

  function wantThumb(info) {
    if (thumbOf(info.key) || thumbBusy.has(info.key)) return;
    thumbBusy.add(info.key);
    thumbJobs.push(info);
    pumpThumbs();
  }

  function pumpThumbs() {
    while (thumbRunning < 2 && thumbJobs.length) {
      const info = thumbJobs.shift();
      thumbRunning++;
      grabThumb(info.url)
        .then(({ thumb, dur }) => {
          store.set("vthumb:" + info.key, thumb);
          store.set("vdur:" + info.key, String(dur));
          paintCards(info.key, thumb, dur);
        })
        .catch(() => paintCards(info.key, "", 0, true))
        .finally(() => {
          thumbRunning--;
          thumbBusy.delete(info.key);
          pumpThumbs();
        });
    }
  }

  function paintCards(key, thumb, dur, failed = false) {
    document.querySelectorAll(`.vcard[data-vkey="${CSS.escape(key)}"]`).forEach((card) => {
      const box = card.querySelector(".vthumb");
      const wait = box.querySelector(".vthumb-wait");
      if (thumb) {
        if (wait) wait.replaceWith(Object.assign(document.createElement("img"), { src: thumb, alt: "" }));
      } else if (failed && wait) wait.textContent = "no preview";
      if (dur) box.querySelector(".vdur").textContent = fmtTime(dur);
    });
  }

  /* ---------- the library ---------- */

  function vcard(info) {
    const thumb = thumbOf(info.key);
    const dur = durOf(info.key);
    const w = watch[info.key];
    const pct = w && !w.done && w.dur ? Math.min(100, (w.pos / w.dur) * 100) : 0;
    return (
      `<a class="vcard" href="${esc(info.url)}" data-path="${esc(info.node.path)}" data-vkey="${esc(info.key)}">` +
      `<span class="vthumb">${thumb ? `<img src="${thumb}" alt="">` : '<span class="vthumb-wait">loading…</span>'}` +
      `<span class="vdur">${dur ? fmtTime(dur) : ""}</span>` +
      (pct > 1 ? `<span class="vprog"><i style="width:${pct.toFixed(1)}%"></i></span>` : "") +
      `</span><span class="vtitle">${esc(info.title)}</span>` +
      `<span class="vsub">${esc(info.name)} · ${humanSize(info.size)} · ${esc(lsDate(info.date))}</span></a>`
    );
  }

  const VSORTS = {
    newest: (a, b) => b.date - a.date,
    title: (a, b) => a.title.localeCompare(b.title),
    duration: (a, b) => durOf(b.key) - durOf(a.key),
    size: (a, b) => b.size - a.size,
    watched: (a, b) => ((watch[b.key] && watch[b.key].at) || 0) - ((watch[a.key] && watch[a.key].at) || 0),
  };

  async function mountLibrary(el) {
    if (el.dataset.ready) return;
    el.dataset.ready = "1";
    await FS.ready;
    await S3.ready;
    await s3Ensure(el.dataset.dir);
    const dir = lookup(el.dataset.dir);
    const items = dir ? videosIn(dir) : [];
    if (!items.length) {
      el.innerHTML = `<p class="muted">No videos in ${esc(el.dataset.dir)}.</p>`;
      return;
    }
    const state = {
      q: "",
      sort: store.get("vsort", "newest"),
      reverse: store.get("vsort-rev", "0") === "1",
      size: Number(store.get("vsize", "240")) || 240,
    };
    if (!VSORTS[state.sort]) state.sort = "newest";
    const total = items.reduce((n, i) => n + i.size, 0);
    el.style.setProperty("--card", state.size + "px");
    el.innerHTML =
      `<div class="vlib-head"><span class="vlib-path">${esc(el.dataset.dir)}</span>` +
      `<span class="muted">${items.length} video${items.length === 1 ? "" : "s"} · ${humanSize(total)}</span></div>` +
      `<div class="vlib-tools">` +
      `<label class="vlib-filter">filter <input type="search" class="vlib-q" placeholder="title or file name" spellcheck="false" autocomplete="off"></label>` +
      `<span class="vlib-sorts">sort ${Object.keys(VSORTS).map((k) => `<button type="button" data-vsort="${k}">${k}</button>`).join("")}</span>` +
      `<label class="vlib-zoom">size <input type="range" class="vlib-size" min="160" max="440" step="20" value="${state.size}"></label>` +
      `</div><div class="vlib-continue" hidden><p class="vlib-label">continue watching</p><div class="vlib-row"></div></div>` +
      `<p class="vlib-label vlib-count"></p><div class="vlib-grid"></div>`;

    const grid = el.querySelector(".vlib-grid");
    const cont = el.querySelector(".vlib-continue");
    const count = el.querySelector(".vlib-count");
    const draw = () => {
      const q = state.q.toLowerCase();
      let shown = items.filter((i) => !q || i.title.toLowerCase().includes(q) || i.name.toLowerCase().includes(q));
      shown.sort(VSORTS[state.sort]);
      if (state.reverse) shown.reverse();
      grid.innerHTML = shown.map(vcard).join("") || '<p class="muted">Nothing matches.</p>';
      count.textContent = q ? `${shown.length} of ${items.length}` : "all videos";
      const going = items
        .filter((i) => watch[i.key] && !watch[i.key].done && watch[i.key].pos > 3)
        .sort(VSORTS.watched)
        .slice(0, 6);
      cont.hidden = !!q || !going.length;
      cont.querySelector(".vlib-row").innerHTML = going.map(vcard).join("");
      el.querySelectorAll("[data-vsort]").forEach((b) => {
        const on = b.dataset.vsort === state.sort;
        b.setAttribute("aria-pressed", String(on));
        b.textContent = b.dataset.vsort + (on ? (state.reverse ? " ▲" : " ▼") : "");
      });
      items.forEach(wantThumb);
    };
    el.addEventListener("input", (e) => {
      if (e.target.matches(".vlib-q")) {
        state.q = e.target.value.trim();
        draw();
      } else if (e.target.matches(".vlib-size")) {
        state.size = Number(e.target.value);
        el.style.setProperty("--card", state.size + "px");
        store.set("vsize", String(state.size));
      }
    });
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-vsort]");
      if (!b) return;
      if (state.sort === b.dataset.vsort) state.reverse = !state.reverse;
      else {
        state.sort = b.dataset.vsort;
        state.reverse = false;
      }
      store.set("vsort", state.sort);
      store.set("vsort-rev", state.reverse ? "1" : "0");
      draw();
    });
    el.redraw = draw;
    draw();
  }

  /* Hover a card for a moment and it plays, muted, like playful. */
  let previewTimer = null;
  document.addEventListener("mouseover", (e) => {
    const card = e.target.closest && e.target.closest(".vcard");
    if (!card || !finePointer || card.contains(e.relatedTarget)) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (!card.matches(":hover") || card.querySelector(".vpreview")) return;
      const v = Object.assign(document.createElement("video"), { muted: true, loop: true, autoplay: true, playsInline: true, className: "vpreview" });
      v.src = card.getAttribute("href");
      card.querySelector(".vthumb").appendChild(v);
    }, 800);
  });
  document.addEventListener("mouseout", (e) => {
    const card = e.target.closest && e.target.closest(".vcard");
    if (!card || card.contains(e.relatedTarget)) return;
    clearTimeout(previewTimer);
    const v = card.querySelector(".vpreview");
    if (v) {
      v.pause();
      v.remove();
    }
  });

  /* ---------- the player ---------- */

  function playerHtml(info, dirPath) {
    return (
      `<figure class="vplayer" tabindex="0" data-vkey="${esc(info.key)}" aria-label="${esc(info.title)}">` +
      `<div class="vp-stage"><video playsinline preload="metadata" src="${esc(info.url)}"></video>` +
      `<button type="button" class="vp-big" data-vp="play" aria-label="Play">▶</button></div>` +
      `<div class="vp-seek" aria-label="Seek"><i class="vp-buf"></i><i class="vp-fill"></i><i class="vp-knob"></i>` +
      `<span class="vp-tip" hidden><canvas width="160" height="90"></canvas><b>0:00</b></span></div>` +
      `<div class="vp-bar">` +
      `<button type="button" data-vp="play">[play]</button>` +
      `<span class="vp-time"><b class="vp-cur">0:00</b> / <span class="vp-dur">${fmtTime(durOf(info.key))}</span></span>` +
      `<button type="button" data-vp="back" title="Back 10 seconds">[-10s]</button>` +
      `<button type="button" data-vp="fwd" title="Forward 10 seconds">[+10s]</button>` +
      `<span class="vp-gap"></span>` +
      `<button type="button" data-vp="mute" title="Mute">[vol]</button>` +
      `<input type="range" class="vp-vol" min="0" max="1" step="0.05" value="1" aria-label="Volume">` +
      `<button type="button" data-vp="speed" title="Speed">[1x]</button>` +
      (document.pictureInPictureEnabled ? `<button type="button" data-vp="pip" title="Picture in picture">[pip]</button>` : "") +
      `<button type="button" data-vp="full" title="Fullscreen">[full]</button>` +
      `<a class="vp-dl" href="${esc(info.download)}" download="${esc(info.name)}">[download]</a>` +
      `</div><figcaption>` +
      `<div class="vp-head"><span class="vp-title">${esc(info.title)}</span>` +
      (dirPath ? `<a class="run" href="#" data-cmd="play ${esc(rel(dirPath))}">[← library]</a>` : "") +
      `</div>` +
      (info.description ? `<p class="vp-desc">${esc(info.description)}</p>` : "") +
      `<p class="vp-info"><span class="vp-len">${fmtTime(durOf(info.key))}</span> · ${humanSize(info.size)} · ${esc(info.node.path)}</p>` +
      `<p class="vp-resume" hidden></p>` +
      `<p class="vp-keys">click the video, then: space play · ←/→ 5s (shift 10s) · ↑/↓ volume · 0–9 jump · double-click fullscreen</p>` +
      `</figcaption></figure>`
    );
  }

  function mountPlayer(fig) {
    if (fig.dataset.ready) return;
    fig.dataset.ready = "1";
    const key = fig.dataset.vkey;
    const v = fig.querySelector("video");
    const $p = (s) => fig.querySelector(s);
    const seek = $p(".vp-seek");
    const tip = $p(".vp-tip");
    const tipCtx = tip.querySelector("canvas").getContext("2d");
    const vol = $p(".vp-vol");
    let lastSave = 0;
    let scrubbing = false;
    let peek = null;
    let peekBusy = false;
    let peekWant = null;

    v.volume = Number(store.get("vvol", "1"));
    vol.value = String(v.volume);
    v.muted = store.get("vmute", "0") === "1";

    const save = (done = false) => {
      if (v.duration) saveWatch(key, v.currentTime, v.duration, done);
    };
    const sync = () => {
      const d = v.duration || 0;
      const pct = d ? (v.currentTime / d) * 100 : 0;
      $p(".vp-fill").style.width = pct + "%";
      $p(".vp-knob").style.left = pct + "%";
      $p(".vp-cur").textContent = fmtTime(v.currentTime);
      if (v.buffered.length && d) $p(".vp-buf").style.width = (v.buffered.end(v.buffered.length - 1) / d) * 100 + "%";
    };
    const label = () => {
      fig.querySelectorAll('[data-vp="play"]').forEach((b) => {
        if (b.classList.contains("vp-big")) b.hidden = !v.paused;
        else b.textContent = v.paused ? "[play]" : "[pause]";
      });
      $p('[data-vp="mute"]').textContent = v.muted || v.volume === 0 ? "[muted]" : `[vol ${Math.round(v.volume * 100)}%]`;
      $p('[data-vp="speed"]').textContent = `[${v.playbackRate}x]`;
      fig.classList.toggle("is-playing", !v.paused);
    };
    const jump = (t) => {
      if (!v.duration) return;
      v.currentTime = Math.max(0, Math.min(v.duration - 0.05, t));
      sync();
    };
    const timeAt = (clientX) => {
      const r = seek.getBoundingClientRect();
      return { t: Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (v.duration || 0), x: clientX - r.left, w: r.width };
    };
    const toggle = () => (v.paused ? v.play().catch(() => {}) : v.pause());
    const full = () => (document.fullscreenElement ? document.exitFullscreen() : fig.requestFullscreen && fig.requestFullscreen().catch(() => {}));

    v.addEventListener("loadedmetadata", () => {
      $p(".vp-dur").textContent = fmtTime(v.duration);
      $p(".vp-len").textContent = fmtTime(v.duration);
      store.set("vdur:" + key, String(v.duration));
      const w = watch[key];
      if (w && !w.done && w.pos > 5 && w.pos < v.duration - 5) {
        v.currentTime = w.pos;
        const note = $p(".vp-resume");
        note.hidden = false;
        note.innerHTML = `Resumed at ${fmtTime(w.pos)}. <button type="button" data-vp="restart">[start over]</button>`;
      }
      sync();
    });
    v.addEventListener("timeupdate", () => {
      if (!scrubbing) sync();
      if (Date.now() - lastSave > 5000) {
        lastSave = Date.now();
        save();
      }
    });
    v.addEventListener("progress", sync);
    v.addEventListener("play", () => {
      document.querySelectorAll(".vplayer video").forEach((o) => o !== v && o.pause());
      label();
    });
    v.addEventListener("pause", () => {
      label();
      save();
    });
    v.addEventListener("ended", () => {
      label();
      save(true);
    });
    v.addEventListener("volumechange", () => {
      vol.value = String(v.volume);
      store.set("vvol", String(v.volume));
      store.set("vmute", v.muted ? "1" : "0");
      label();
    });
    v.addEventListener("ratechange", label);
    v.addEventListener("error", () => {
      const note = $p(".vp-resume");
      note.hidden = false;
      note.classList.add("err");
      note.textContent = "This browser can't play this file. Try [download].";
    });
    window.addEventListener("pagehide", () => save());

    fig.addEventListener("click", (e) => {
      const b = e.target.closest("[data-vp]");
      if (e.target === v) {
        toggle();
        fig.focus({ preventScroll: true });
        return;
      }
      if (!b) return;
      const act = b.dataset.vp;
      if (act === "play") toggle();
      else if (act === "back") jump(v.currentTime - 10);
      else if (act === "fwd") jump(v.currentTime + 10);
      else if (act === "mute") v.muted = !v.muted;
      else if (act === "speed") v.playbackRate = VIDEO_SPEEDS[(VIDEO_SPEEDS.indexOf(v.playbackRate) + 1) % VIDEO_SPEEDS.length] || 1;
      else if (act === "pip") (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => {});
      else if (act === "full") full();
      else if (act === "restart") {
        jump(0);
        $p(".vp-resume").hidden = true;
      }
      fig.focus({ preventScroll: true });
    });
    fig.addEventListener("dblclick", (e) => {
      if (e.target === v) full();
    });
    vol.addEventListener("input", () => {
      v.volume = Number(vol.value);
      v.muted = v.volume === 0;
    });

    /* The seek bar: drag to scrub; hover to see the time and that frame. */
    const drawPeek = () => {
      if (peekBusy || peekWant === null) return;
      if (!peek) {
        peek = Object.assign(document.createElement("video"), { muted: true, preload: "auto", playsInline: true });
        peek.src = v.currentSrc || v.src;
        peek.addEventListener("seeked", () => {
          tipCtx.drawImage(peek, 0, 0, 160, 90);
          peekBusy = false;
          drawPeek();
        });
      }
      peekBusy = true;
      const t = peekWant;
      peekWant = null;
      try {
        peek.currentTime = t;
      } catch {
        peekBusy = false;
      }
    };
    seek.addEventListener("pointermove", (e) => {
      if (!v.duration) return;
      const { t, x, w } = timeAt(e.clientX);
      tip.hidden = false;
      tip.style.left = Math.max(82, Math.min(w - 82, x)) + "px";
      tip.querySelector("b").textContent = fmtTime(t);
      if (e.pointerType === "mouse") {
        peekWant = t;
        drawPeek();
      }
      if (scrubbing) {
        jump(t);
      }
    });
    seek.addEventListener("pointerleave", () => {
      if (!scrubbing) tip.hidden = true;
    });
    seek.addEventListener("pointerdown", (e) => {
      scrubbing = true;
      seek.setPointerCapture(e.pointerId);
      jump(timeAt(e.clientX).t);
    });
    seek.addEventListener("pointerup", (e) => {
      scrubbing = false;
      seek.releasePointerCapture(e.pointerId);
      tip.hidden = true;
      save();
    });

    fig.addEventListener("keydown", (e) => {
      if (e.target.matches("input") || e.metaKey || e.ctrlKey || e.altKey) return;
      /* Only keys a command never starts with. Letters go back to the
         prompt, so typing the next command just works. */
      const k = e.key;
      const step = e.shiftKey ? 10 : 5;
      let handled = true;
      if (k === " ") toggle();
      else if (k === "ArrowLeft") jump(v.currentTime - step);
      else if (k === "ArrowRight") jump(v.currentTime + step);
      else if (k === "ArrowUp") v.volume = Math.min(1, v.volume + 0.1);
      else if (k === "ArrowDown") v.volume = Math.max(0, v.volume - 0.1);
      else if (k === "Home") jump(0);
      else if (k === "End") jump(v.duration);
      else if (/^[0-9]$/.test(k)) jump((v.duration || 0) * (Number(k) / 10));
      else if (k === "Escape" && document.fullscreenElement) handled = false;
      else {
        handled = false;
        if (k.length === 1 || k === "Enter" || k === "Backspace") input.focus({ preventScroll: true });
      }
      if (handled) e.preventDefault();
    });

    label();
    if (fig.dataset.autoplay) v.play().catch(() => {});
  }

  /* What `play`, `cat` and `open` print for a video file. */
  function playVideo(node, io) {
    const dir = lookup(dirOf(node.path));
    io.print(playerHtml(videoInfo(node), dir && videosIn(dir).length > 1 ? dir.path : null).replace('<figure class="vplayer"', '<figure class="vplayer" data-autoplay="1"'));
    return 0;
  }

  /* An image printed in the scrollback, like iTerm's imgcat. Click it for full size. */
  const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;
  function imgcat(src, caption = "") {
    return (
      `<figure class="imgcat"><a href="${esc(src)}" target="_blank" rel="noopener">` +
      `<img src="${esc(src)}" alt="${esc(caption)}"></a>` +
      (caption ? `<figcaption>${esc(caption)}</figcaption>` : "") +
      `</figure>`
    );
  }

  function fetchPage(url) {
    if (!pages.has(url)) {
      pages.set(
        url,
        fetch(url)
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
          .then((html) => new DOMParser().parseFromString(html, "text/html"))
          .catch((e) => {
            pages.delete(url);
            throw e;
          }),
      );
    }
    return pages.get(url);
  }

  async function fetchText(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    return r.text();
  }

  /** The text a file holds: its markdown, or for fetched files the raw body. */
  async function textOf(node) {
    if (node.text != null) return node.text;
    if (node.fetchText && node.url) return fetchText(node.textUrl || node.url);
    return "";
  }

  /* ================================================================ *
   * Commands
   * ================================================================ */

  const ALIASES = {
    ll: "ls -l",
    la: "ls -la",
    l: "ls",
    "..": "cd ..",
    less: "cat",
    more: "cat",
    bat: "cat",
    cls: "clear",
    imgcat: "cat",
    dark: "mode dark",
    light: "mode light",
    themes: "theme",
  };

  const READ_ONLY = ["rm", "mv", "cp", "touch", "mkdir", "rmdir", "chmod", "chown", "ln", "vi", "vim", "nvim", "nano", "emacs", "code"];

  function parseFlags(args, known) {
    const flags = new Set();
    const rest = [];
    let opts = true;
    for (const a of args) {
      if (opts && a === "--") opts = false;
      else if (opts && a.length > 1 && a.startsWith("-") && !/^-\d/.test(a)) {
        for (const ch of a.slice(1)) flags.add(ch);
      } else rest.push(a);
    }
    for (const f of flags) if (known && !known.includes(f)) return { bad: f, flags, rest };
    return { flags, rest };
  }

  /** Escape a line, wrapping each match of `re` (global) in <mark>. */
  function markMatches(line, re) {
    let out = "";
    let last = 0;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(line))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      out += esc(line.slice(last, m.index)) + `<mark>${esc(m[0])}</mark>`;
      last = m.index + m[0].length;
    }
    return out + esc(line.slice(last));
  }

  /* ---------- find <words>: search the whole filesystem ----------
     After quirky's search box: case-insensitive, every word must match,
     ranked so a hit in a name or title beats one deep in the text. */

  const isPathArg = (a) => /^[.~/]/.test(a);
  const reEscape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function search(args, io) {
    const terms = args.filter((a) => !isPathArg(a)).map((t) => t.toLowerCase()).filter(Boolean);
    const roots = args.filter(isPathArg);
    if (!terms.length) return io.err("usage: find <words> [path ...]");
    const bases = [];
    for (const r of roots.length ? roots : ["~"]) {
      const node = lookup(resolve(r));
      if (!node) return io.err(`find: ${r}: No such file or directory`);
      bases.push(node.path);
    }
    const inRoots = (p) => bases.some((b) => p === b || b === "~" || p.startsWith(b + "/"));
    const re = new RegExp(terms.map(reEscape).join("|"), "gi");
    const count = (hay, t) => {
      let n = 0;
      for (let i = hay.indexOf(t); i !== -1 && n < 20; i = hay.indexOf(t, i + t.length)) n++;
      return n;
    };

    const results = [];
    for (const node of FS.nodes.values()) {
      if (node.type === "link" || node.path === "~" || !inRoots(node.path)) continue;
      const fields = {
        name: baseOf(node.path).toLowerCase(),
        title: (node.title || "").toLowerCase(),
        tags: (node.tags || []).join(" ").toLowerCase(),
        description: (node.description || "").toLowerCase(),
        text: (node.text || "").toLowerCase(),
      };
      let score = 0;
      const where = new Set();
      const ok = terms.every((t) => {
        let hit = false;
        for (const [field, weight] of [["name", 10], ["title", 6], ["tags", 4], ["description", 3]]) {
          if (fields[field].includes(t)) {
            score += weight;
            where.add(field);
            hit = true;
          }
        }
        const n = count(fields.text, t);
        if (n) {
          score += Math.min(n, 5);
          hit = true;
        }
        return hit;
      });
      if (ok) results.push({ node, score, where });
    }
    if (!results.length) {
      io.err(`find: no matches for ${args.filter((a) => !isPathArg(a)).map((a) => `"${a}"`).join(" ")}`);
      return 1;
    }
    results.sort((a, b) => b.score - a.score || a.node.path.localeCompare(b.node.path));

    const snippet = (line) => {
      re.lastIndex = 0;
      const m = re.exec(line);
      let start = 0;
      let text = line;
      if (m && line.length > 100) {
        start = Math.max(0, m.index - 30);
        text = (start ? "…" : "") + line.slice(start, start + 96) + (start + 96 < line.length ? "…" : "");
      }
      return markMatches(text, re);
    };

    const out = [];
    let lineHits = 0;
    for (const { node, where } of results) {
      const label = node.path + (node.type === "dir" ? "/" : "");
      const hits = [];
      (node.text || "").split("\n").forEach((line, i) => {
        re.lastIndex = 0;
        if (re.test(line)) hits.push([i + 1, line.trim()]);
      });
      lineHits += hits.length;
      const found = [...where];
      if (hits.length) found.push(`${hits.length} line${hits.length === 1 ? "" : "s"}`);
      const title = node.title ? `  ${markMatches(node.title, re)}` : "";
      out.push(
        `<div class="find-hit"><div class="line">${nameLink(node, label)}${title}  <span class="muted">[${esc(found.join(", "))}]</span></div>` +
          hits
            .slice(0, 3)
            .map(([n, line]) => `<div class="line find-line"><span class="c-gr">${n}</span><span class="c-cy">:</span> ${snippet(line)}</div>`)
            .join("") +
          (hits.length > 3 ? `<div class="line find-line muted">… ${hits.length - 3} more</div>` : "") +
          `</div>`,
      );
    }
    const n = results.length;
    out.push(`<p class="muted">${n} result${n === 1 ? "" : "s"}${lineHits ? `, ${lineHits} matching line${lineHits === 1 ? "" : "s"}` : ""}.</p>`);
    io.print(out.join(""));
    return 0;
  }

  /* ---------- ASCII tables, for `posts` and `tags` ----------
     groups: arrays of rows, with a rule between groups. A cell is [text, html]:
     the text sets the width and the html is drawn. A null html means plain
     text. opts.right lists right-aligned columns. opts.wrap lists the columns
     that wrap to fit the screen; their cells are plain text, and a newline in
     one starts a new line. */

  function wrapText(text, width) {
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

  function asciiTable(head, groups, { right = [], wrap = [] } = {}) {
    const rows = groups.flat();
    const longest = (t) => Math.max(...t.split("\n").map((l) => l.length));
    const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => longest(r[c][0]))));
    if (wrap.length) {
      /* Share what the fixed columns leave between the wrapping ones, in
         proportion to how wide each wants to be. */
      const fixed = widths.reduce((n, w, c) => (wrap.includes(c) ? n : n + w), 0) + 3 * head.length + 1;
      const room = size().cols - fixed;
      const want = wrap.reduce((n, c) => n + widths[c], 0);
      if (want > room) for (const c of wrap) widths[c] = Math.max(head[c].length, 16, Math.floor((room * widths[c]) / want));
    }
    const rule = `<span class="muted">+${widths.map((w) => "-".repeat(w + 2)).join("+")}+</span>`;
    const bar = `<span class="muted">|</span>`;
    const cell = (text, html, c) => {
      const pad = " ".repeat(Math.max(0, widths[c] - text.length));
      return " " + (right.includes(c) ? pad + html : html + pad) + " ";
    };
    /* One row can take several lines when its wrapped cell does. */
    const draw = (r) => {
      const cols = r.map(([text, html], c) => (wrap.includes(c) ? wrapText(text, widths[c]).map((t) => [t, esc(t)]) : [[text, html ?? esc(text)]]));
      const height = Math.max(...cols.map((l) => l.length));
      const out = [];
      for (let i = 0; i < height; i++) out.push(bar + cols.map((l, c) => cell(...(l[i] || ["", ""]), c)).join(bar) + bar);
      return out;
    };
    const out = [rule, ...draw(head.map((h) => [h, `<b>${h}</b>`])), rule];
    for (const g of groups) out.push(...g.flatMap(draw), rule);
    return `<pre class="ascii-table">${out.join("\n")}</pre>`;
  }

  const COMMANDS = {
    help: {
      usage: "help",
      desc: "list every command",
      run(args, io) {
        const rows = Object.entries(COMMANDS)
          .filter(([, c]) => !c.hidden)
          .map(([name, c]) => `<dt><a class="name" href="#" data-cmd="man ${esc(name)}">${esc(c.usage)}</a></dt><dd>${esc(c.desc)}</dd>`)
          .join("");
        io.print(`<p>${esc(shellName())} on ${esc(CFG.title)}. These commands work here:</p>`);
        io.print(`<dl class="help-grid">${rows}</dl>`);
        io.print(
          `<p class="muted">Keys: ↑/↓ history · Tab completes (twice lists) · Ctrl+L clear · Ctrl+C cancel · Ctrl+A/E/U/K/W edit. ` +
            `Chain with &amp;&amp; and ;. Click any name to run it.</p>`,
        );
        return 0;
      },
    },

    man: {
      usage: "man <command>",
      desc: "show the manual for a command",
      run(args, io) {
        const name = args[0];
        if (!name) return io.err("What manual page do you want?\nFor example, try 'man ls'.");
        const c = COMMANDS[name];
        if (!c) return io.err(`No manual entry for ${name}`);
        const head = `${name.toUpperCase()}(1)`;
        io.print(
          `<pre class="text">${esc(head)}${" ".repeat(Math.max(2, 46 - head.length * 2))}${esc(CFG.title)} Manual${" ".repeat(4)}${esc(head)}\n\n` +
            `<b>NAME</b>\n     ${esc(name)} – ${esc(c.desc)}\n\n<b>SYNOPSIS</b>\n     ${esc(c.usage)}\n` +
            (c.man ? `\n<b>DESCRIPTION</b>\n${esc(c.man).replace(/^/gm, "     ")}\n` : "") +
            `</pre>`,
        );
        return 0;
      },
    },

    ls: {
      usage: "ls [-alt1] [path ...]",
      desc: "list directory contents",
      man: "-l  long format: mode, links, owner, group, size, date, name\n-a  include . and .. and dotfiles\n-t  sort by date, newest first\n-1  one name per line",
      run(args, io) {
        const { flags, rest, bad } = parseFlags(glob(args), ["l", "a", "t", "1", "h", "G", "F", "A"]);
        if (bad) return io.err(`ls: invalid option -- ${bad}\nusage: ls [-alt1] [file ...]`);
        const targets = rest.length ? rest : ["."];
        const long = flags.has("l");
        const all = flags.has("a") || flags.has("A");
        let status = 0;
        const fileArgs = [];
        const dirArgs = [];
        for (const arg of targets) {
          const node = lookup(resolve(arg));
          if (!node) {
            io.err(`ls: ${arg}: No such file or directory`);
            status = 1;
          } else if (node.denied) {
            io.err(`ls: ${arg}: ${node.denied}`);
            status = 1;
          } else if (node.type === "dir") dirArgs.push([arg, node]);
          else fileArgs.push([arg, node]);
        }
        const render = (items) =>
          long
            ? `<div class="ls-l">${items.map(([n, label]) => lsRow(n, label)).join("")}</div>`
            : `<div class="ls-c"${flags.has("1") ? ' style="flex-direction:column"' : ""}>${items.map(([n, label]) => nameLink(n, label)).join("")}</div>`;
        if (fileArgs.length) io.print(render(fileArgs.map(([arg, n]) => [n, arg])));
        dirArgs.forEach(([arg, dir], i) => {
          let kids = dir.children.filter((c) => all || !isHidden(c));
          kids.sort(flags.has("t") ? (a, b) => b.date - a.date || baseOf(a.path).localeCompare(baseOf(b.path)) : (a, b) => baseOf(a.path).localeCompare(baseOf(b.path)));
          let items = kids.map((k) => [k]);
          if (flags.has("a")) {
            const up = dir.path === "~" ? null : lookup(dirOf(dir.path));
            items = [[dir, "./"], ...(up ? [[up, "../"]] : []), ...items];
          }
          if (dirArgs.length + fileArgs.length > 1) io.print(`<p>${i || fileArgs.length ? "<br>" : ""}${esc(arg)}:</p>`);
          if (long) io.print(`<div class="ls-l"><div class="total">total ${kids.length * 8}</div></div>`);
          if (items.length) io.print(render(items));
          if (dir.truncated) io.print('<p class="muted">… the listing stops at 1000 entries.</p>');
          const vids = dir.children.filter((c) => c.video).length;
          if (vids && dirArgs.length === 1) {
            const cmd = rel(dir.path) === "." ? "play" : `play ${rel(dir.path)}`;
            io.print(`<p class="muted">${vids} video${vids === 1 ? "" : "s"} here. <a class="run" href="#" data-cmd="${esc(cmd)}">${esc(cmd)}</a> to browse them.</p>`);
          }
        });
        if (targets.length === 1 && dirArgs.length === 1 && dirArgs[0][1].url) {
          io.go(dirArgs[0][1].url, dirArgs[0][1].path === "~" ? null : baseOf(dirArgs[0][1].path));
        }
        return status;
      },
    },

    cd: {
      usage: "cd [dir | - | ~]",
      desc: "change the working directory",
      run(args, io) {
        let arg = args[0];
        if (arg === "-") arg = oldCwd;
        const path = resolve(arg ?? "~");
        if (path === null) return io.err(`cd: permission denied: ${arg}`);
        const node = lookup(path);
        if (!node) return io.err(`cd: no such file or directory: ${arg}`);
        if (node.type !== "dir") return io.err(`cd: not a directory: ${arg}`);
        if (node.denied) return io.err(`cd: permission denied: ${arg}`);
        if (args[0] === "-") io.print(esc(path));
        oldCwd = cwd;
        setCwd(path);
        return 0;
      },
    },

    pwd: {
      usage: "pwd",
      desc: "print the working directory",
      run(args, io) {
        io.print(esc(fullPath(cwd)));
        return 0;
      },
    },

    cat: {
      usage: "cat <file ...>",
      desc: "print files (also less, more, bat)",
      async run(args, io) {
        const files = glob(args.filter((a) => !a.startsWith("-")));
        if (!files.length) return io.err("cat: reading from stdin isn't supported here; name a file.");
        let status = 0;
        for (const arg of files) {
          const path = resolve(arg);
          if (path === null) {
            io.err(`cat: ${arg}: Permission denied`);
            status = 1;
            continue;
          }
          const node = follow(lookup(path));
          if (!node) {
            io.err(`cat: ${arg}: No such file or directory`);
            status = 1;
          } else if (node.type === "dir") {
            io.err(`cat: ${arg}: Is a directory`);
            status = 1;
          } else if (node.image) {
            io.print(imgcat(node.image, node.title));
          } else if (node.video) {
            playVideo(node, io);
          } else if (node.pdf) {
            io.print(pdfFigure(node.url, node.path, { size: node.size, download: node.s3 ? s3Url(s3Rel(node.path), "&download=1") : node.url }));
          } else if (node.binary) {
            io.err(`cat: ${arg}: binary file (${humanSize(node.size || 0)}); open it to download`);
          } else if (node.fetchText || !node.url) {
            try {
              const text = await textOf(node);
              if (node.s3 && text.includes("\u0000")) {
                node.binary = true;
                io.err(`cat: ${arg}: binary file (${humanSize(node.size || 0)}); open it to download`);
                continue;
              }
              if (node.s3 && node.size > S3_TEXT_MAX) io.print(`<p class="muted">The first ${humanSize(S3_TEXT_MAX)} of ${humanSize(node.size)}:</p>`);
              const lines = text.split("\n");
              const clip = lines.length > 80;
              io.print(`<pre class="text">${esc(lines.slice(0, 80).join("\n"))}</pre>`);
              if (clip) io.print(`<p class="muted">… ${lines.length - 80} more lines. <a href="${esc(node.url)}" target="_blank" rel="noopener">open ${esc(baseOf(node.path))}</a></p>`);
            } catch {
              io.err(`cat: ${arg}: Input/output error`);
              status = 1;
            }
          } else {
            try {
              const doc = await fetchPage(node.url);
              const outputs = doc.querySelectorAll("#session .cmd .output");
              const output = outputs[outputs.length - 1];
              io.print(output ? output.innerHTML : "");
              io.go(node.url, doc.title, node.path);
            } catch {
              io.err(`cat: ${arg}: Input/output error`);
              status = 1;
            }
          }
        }
        return status;
      },
    },

    head: {
      usage: "head [-n N] <file ...>",
      desc: "first lines of a file's markdown",
      async run(args, io) {
        let n = 10;
        const files = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-n") n = parseInt(args[++i], 10);
          else if (/^-\d+$/.test(args[i])) n = parseInt(args[i].slice(1), 10);
          else files.push(args[i]);
        }
        if (!Number.isFinite(n) || n < 0) return io.err("head: illegal line count");
        if (!files.length) return io.err("usage: head [-n lines] file ...");
        let status = 0;
        const list = glob(files);
        for (const arg of list) {
          const node = follow(lookup(resolve(arg)));
          if (!node) { io.err(`head: ${arg}: No such file or directory`); status = 1; continue; }
          if (node.type === "dir") { io.err(`head: ${arg}: Is a directory`); status = 1; continue; }
          const text = await textOf(node).catch(() => "");
          if (list.length > 1) io.print(`<p>==&gt; ${esc(arg)} &lt;==</p>`);
          io.print(`<pre class="text">${esc(text.replace(/^\n/, "").split("\n").slice(0, n).join("\n"))}</pre>`);
        }
        return status;
      },
    },

    wc: {
      usage: "wc <file ...>",
      desc: "count lines, words and bytes",
      async run(args, io) {
        const files = glob(args.filter((a) => !a.startsWith("-")));
        if (!files.length) return io.err("usage: wc file ...");
        const rows = [];
        const total = [0, 0, 0];
        let status = 0;
        for (const arg of files) {
          const node = follow(lookup(resolve(arg)));
          if (!node || node.type === "dir") {
            io.err(`wc: ${arg}: ${node ? "read: Is a directory" : "open: No such file or directory"}`);
            status = 1;
            continue;
          }
          const text = await textOf(node).catch(() => "");
          const c = [(text.match(/\n/g) || []).length, (text.match(/\S+/g) || []).length, new TextEncoder().encode(text).length];
          c.forEach((v, i) => (total[i] += v));
          rows.push([...c, arg]);
        }
        if (rows.length > 1) rows.push([...total, "total"]);
        io.print(`<pre class="text">${rows.map((r) => r.slice(0, 3).map((v) => String(v).padStart(8)).join("") + " " + esc(r[3])).join("\n")}</pre>`);
        return status;
      },
    },

    grep: {
      usage: "grep [-inl] <pattern> [path ...]",
      desc: "search the blog (always recursive)",
      man: "-i  ignore case\n-n  show line numbers\n-l  only list matching files\nPatterns are JavaScript regular expressions.",
      async run(args, io) {
        const { flags, rest, bad } = parseFlags(args, ["i", "n", "l", "r", "R", "E", "F", "w"]);
        if (bad) return io.err(`grep: invalid option -- ${bad}\nusage: grep [-inl] pattern [path ...]`);
        const [pattern, ...paths] = rest;
        if (pattern == null) return io.err("usage: grep [-inl] pattern [path ...]");
        let re;
        const src = flags.has("F") ? pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pattern;
        try {
          re = new RegExp(flags.has("w") ? `\\b(?:${src})\\b` : src, flags.has("i") ? "gi" : "g");
        } catch {
          return io.err(`grep: invalid regular expression: ${pattern}`);
        }
        const roots = paths.length ? glob(paths) : ["."];
        const files = [];
        const seen = new Set();
        const walk = (node) => {
          if (!node) return;
          if (node.type === "dir") node.children.forEach(walk);
          else if (node.type === "file" && !seen.has(node.path)) {
            seen.add(node.path);
            files.push(node);
          }
        };
        for (const r of roots) {
          const node = lookup(resolve(r));
          if (!node) io.err(`grep: ${r}: No such file or directory`);
          walk(node && node.type === "link" ? follow(node) : node);
        }
        files.sort((a, b) => a.path.localeCompare(b.path));
        const out = [];
        let hits = 0;
        for (const f of files) {
          if (f.fetchText) continue;
          const lines = (f.text || "").split("\n");
          const label = nameLink(f, rel(f.path));
          let matched = false;
          lines.forEach((line, i) => {
            re.lastIndex = 0;
            if (!re.test(line)) return;
            matched = true;
            hits++;
            if (flags.has("l") || out.length > 300) return;
            const marked = markMatches(line, re);
            out.push(`<div class="line">${label}<span class="c-cy">:</span>${flags.has("n") ? `<span class="c-gr">${i + 1}</span><span class="c-cy">:</span>` : ""}${marked}</div>`);
          });
          if (matched && flags.has("l")) out.push(`<div>${label}</div>`);
        }
        if (out.length) io.print(out.join(""));
        if (out.length > 300) io.print(`<p class="muted">… ${hits - 300} more matches</p>`);
        return hits ? 0 : 1;
      },
    },

    find: {
      usage: "find <words> | find [path] [-name glob] [-type f|d]",
      desc: "search names, titles, tags and contents",
      man:
        "find <words> [path ...]\n" +
        "  Search every file and folder for the words: names, titles, tags,\n" +
        "  descriptions and contents. Case is ignored. Every word must match.\n" +
        "  Quote a phrase to match it whole. Paths (starting with ., ~ or /)\n" +
        "  narrow the search.\n\n" +
        "find [path] [-name glob] [-type f|d|l]\n" +
        "  The classic find: list paths under path, by name or type.",
      run(args, io) {
        /* Words mean a search. Only paths, or a -primary, mean the classic find. */
        if (!args.some((a) => a.startsWith("-")) && args.some((a) => !isPathArg(a))) return search(args, io);
        let root = ".";
        let name = null;
        let type = null;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-name" || args[i] === "-iname") name = new RegExp("^" + (args[++i] || "*").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", args[i - 1] === "-iname" ? "i" : "");
          else if (args[i] === "-type") type = args[++i];
          else if (!args[i].startsWith("-")) root = args[i];
          else return io.err(`find: ${args[i]}: unknown primary or operator`);
        }
        const base = lookup(resolve(root));
        if (!base) return io.err(`find: ${root}: No such file or directory`);
        const lines = [];
        const walk = (node) => {
          const shown = root + node.path.slice(base.path.length);
          const okType = !type || (type === "d" ? node.type === "dir" : type === "l" ? node.type === "link" : node.type !== "dir");
          if (okType && (!name || name.test(baseOf(node.path)))) lines.push(`<div>${nameLink(node, shown)}</div>`);
          if (node.type === "dir") [...node.children].sort((a, b) => a.path.localeCompare(b.path)).forEach(walk);
        };
        walk(base);
        io.print(lines.join(""));
        return 0;
      },
    },

    search: {
      hidden: true,
      usage: "search <words> [path ...]",
      desc: "",
      run(args, io) {
        return search(args, io);
      },
    },

    play: {
      usage: "play [folder | video]",
      desc: "browse a folder of videos, or play one",
      man:
        "play            the videos in the folder you're in\n" +
        "play ~/videos   a folder's videos: thumbnails, filter, sort and size;\n" +
        "                hover a card to preview it, click it to play\n" +
        "play clip.mp4   the player (cat and open do the same)\n\n" +
        "The player remembers where you stopped. Click the video, then:\n" +
        "space play/pause, ←/→ 5 seconds (shift for 10), ↑/↓ volume,\n" +
        "0-9 jump to 0%-90%, Home/End the start or end. Double-click for\n" +
        "fullscreen. Any other key goes back to the prompt.\n\n" +
        "Videos come from src/static/videos (~/videos) or any ~/s3 folder.\n" +
        "mp4, m4v, webm, mov and ogv play when the browser can decode them.",
      run(args, io) {
        const arg = args[0] || ".";
        const path = resolve(arg);
        const node = follow(lookup(path));
        if (!node) return io.err(`play: ${arg}: No such file or directory`);
        if (node.denied) return io.err(`play: ${arg}: ${node.denied}`);
        if (node.type === "dir") {
          if (!videosIn(node).length) return io.err(`play: no videos in ${node.path}`);
          io.print(`<section class="vlib" data-dir="${esc(node.path)}"></section>`);
          if (node.url && args.length <= 1) io.go(node.url, "Videos");
          return 0;
        }
        if (!node.video) return io.err(`play: ${arg}: not a video`);
        return playVideo(node, io);
      },
    },

    posts: {
      usage: "posts",
      desc: "a table of posts: title, summary and date",
      man: "Draws every post in ~/posts as a table, newest first: its title, its\nsummary (the description in its front matter) and its date. Click a\ntitle to read the post. To go into the folder, use cd posts.",
      run(args, io) {
        const dir = lookup("~/posts");
        if (!dir) return io.err("posts: ~/posts: No such file or directory");
        const posts = dir.children.filter((n) => n.type === "file").sort((a, b) => b.date - a.date);
        if (!posts.length) {
          io.print('<p class="muted">No posts yet.</p>');
          return 0;
        }
        const rows = posts.map((n) => {
          const title = n.title || baseOf(n.path);
          return [
            [title, nameLink(n, title)],
            [n.description || "", null],
            [lsDate(n.date), `<span class="muted">${lsDate(n.date)}</span>`],
          ];
        });
        io.print(asciiTable(["TITLE", "SUMMARY", "DATE"], [rows], { wrap: [1] }));
        io.print(`<p class="muted">${posts.length} post${posts.length === 1 ? "" : "s"}.</p>`);
        return 0;
      },
    },

    s3: {
      get hidden() {
        return !S3.on;
      },
      usage: "s3",
      desc: "the S3 browser: where ~/s3 points",
      man: "The S3 browser extension. It is off by default. To turn it on, set\nextensions.s3: true in settings.yml and put S3_ENDPOINT, S3_USERNAME and\nS3_PASSWORD in .env. The dev server then mounts ~/s3, which holds every\nbucket that user can list. cd, ls, cat, head, wc, tree and find work there.\ncat prints text and images, and open downloads a file. It is read-only,\nand the S3 server's policies decide what you see.",
      run(args, io) {
        if (!S3.on) return io.err("s3: the S3 browser is off. To turn it on, set extensions.s3: true in settings.yml, put S3_ENDPOINT, S3_USERNAME and S3_PASSWORD in .env, and run the dev server.");
        io.print(
          `<p>Connected to <span class="c-cy">${esc(S3.endpoint)}</span> as <span class="c-yel">${esc(S3.user)}</span>. Read-only.</p>` +
            `<p>Browse it with <a class="run" href="#" data-cmd="cd ~/s3 &amp;&amp; ls -l">cd ~/s3 &amp;&amp; ls -l</a>.</p>`,
        );
        return 0;
      },
    },

    settings: {
      usage: "settings [key ...]",
      desc: "a table of the site's settings",
      man: "Draws settings.yml as a table: each setting, its value and what it is\nfor. Name keys to show only those. To change one, edit settings.yml at\nthe project root and rebuild.",
      async run(args, io) {
        let list;
        try {
          const r = await fetch("/settings.json");
          if (!r.ok) throw new Error(String(r.status));
          list = await r.json();
        } catch {
          return io.err("settings: couldn't read /settings.json");
        }
        if (args.length) {
          const want = args.map((a) => a.toLowerCase());
          want.filter((w) => !list.some((s) => s.key.toLowerCase() === w)).forEach((m) => io.err(`settings: no such setting: ${m}`));
          list = list.filter((s) => want.includes(s.key.toLowerCase()));
          if (!list.length) return 1;
        }
        const rows = list.map((s) => [
          [s.key, `<span class="c-yel">${esc(s.key)}</span>`],
          [s.value, null],
          [s.summary, null],
        ]);
        io.print(asciiTable(["SETTING", "VALUE", "SUMMARY"], rows.map((r) => [r]), { wrap: [1, 2] }));
        io.print('<p class="muted">Edit settings.yml at the project root, then rebuild.</p>');
        return 0;
      },
    },

    tags: {
      usage: "tags [tag ...]",
      desc: "a table of tags and what's tagged",
      man: "Draws every tag in ~/tags as a table, with each post or page that\ncarries it, newest first. Name tags to show only those. Click a tag to\nlist its folder, or a file to read it.",
      run(args, io) {
        const root = lookup("~/tags");
        if (!root) return io.err("tags: ~/tags: No such file or directory");
        let dirs = root.children.filter((c) => c.type === "dir").sort((a, b) => baseOf(a.path).localeCompare(baseOf(b.path)));
        if (args.length) {
          const want = args.map((a) => a.toLowerCase());
          const missing = want.filter((w) => !dirs.some((d) => baseOf(d.path).toLowerCase() === w));
          missing.forEach((m) => io.err(`tags: no such tag: ${m}`));
          dirs = dirs.filter((d) => want.includes(baseOf(d.path).toLowerCase()));
          if (!dirs.length) return 1;
        }
        if (!dirs.length) {
          io.print('<p class="muted">No tags yet.</p>');
          return 0;
        }

        /* Rows of [text, html] cells: the text sets the width, the html is drawn. */
        const groups = dirs.map((d) => {
          const files = d.children
            .map((c) => follow(c) || c)
            .filter((n) => n.type === "file")
            .sort((a, b) => b.date - a.date);
          const tag = baseOf(d.path);
          return files.map((n, i) => {
            const name = baseOf(n.path);
            return [
              i ? ["", ""] : [tag, nameLink(d, tag)],
              i ? ["", ""] : [String(files.length), String(files.length)],
              [name, nameLink(n, name)],
              [lsDate(n.date), `<span class="muted">${lsDate(n.date)}</span>`],
              [n.title || "", esc(n.title || "")],
            ];
          });
        });
        const files = new Set(groups.flat().map((r) => r[2][0]));
        io.print(asciiTable(["TAG", "#", "FILE", "DATE", "TITLE"], groups, { right: [1] }));
        if (!args.length) io.go(root.url || "/tags/", "tags", null);
        io.print(`<p class="muted">${dirs.length} tag${dirs.length === 1 ? "" : "s"}, ${files.size} file${files.size === 1 ? "" : "s"}.</p>`);
        return 0;
      },
    },

    tree: {
      usage: "tree [-a] [path]",
      desc: "draw the filesystem",
      run(args, io) {
        const { flags, rest } = parseFlags(args);
        const arg = rest[0] || ".";
        const root = lookup(resolve(arg));
        if (!root) return io.err(`${arg} [error opening dir]`);
        let dirs = 0;
        let files = 0;
        const lines = [nameLink(root, arg)];
        const walk = (node, pad) => {
          const kids = node.children.filter((c) => flags.has("a") || !isHidden(c)).sort((a, b) => baseOf(a.path).localeCompare(baseOf(b.path)));
          kids.forEach((k, i) => {
            const last = i === kids.length - 1;
            let line = `<span class="muted">${pad}${last ? "└── " : "├── "}</span>${nameLink(k, baseOf(k.path))}`;
            if (k.type === "link") line += ` -&gt; ${esc(k.rel)}`;
            lines.push(line);
            if (k.type === "dir") {
              dirs++;
              walk(k, pad + (last ? "    " : "│   "));
            } else files++;
          });
        };
        if (root.type === "dir") walk(root, "");
        io.print(`<pre class="text">${lines.join("\n")}\n\n${dirs} director${dirs === 1 ? "y" : "ies"}, ${files} file${files === 1 ? "" : "s"}</pre>`);
        return 0;
      },
    },

    open: {
      usage: "open <path | url>",
      desc: "show an image or PDF inline, or load a page for real",
      run(args, io) {
        const arg = args[0];
        if (!arg) return io.err("Usage: open <path | url>");
        if (/^https?:\/\//.test(arg)) {
          if (IMAGE_URL.test(arg)) io.print(imgcat(arg));
          else if (/\.pdf(\?.*)?$/i.test(arg)) io.print(pdfFigure(arg, arg.split("/").pop().split("?")[0]));
          else window.open(arg, "_blank", "noopener");
          return 0;
        }
        const node = follow(lookup(resolve(arg)));
        if (!node) return io.err(`The file ${fullPath(resolve(arg) || arg)} does not exist.`);
        if (node.image) {
          io.print(imgcat(node.image, node.title));
          return 0;
        }
        if (node.video) return playVideo(node, io);
        if (node.pdf) {
          io.print(pdfFigure(node.url, node.path, { size: node.size, download: node.s3 ? s3Url(s3Rel(node.path), "&download=1") : node.url }));
          return 0;
        }
        if (node.s3 && node.type === "file") {
          const a = document.createElement("a");
          a.href = s3Url(s3Rel(node.path), "&download=1");
          a.download = baseOf(node.path);
          document.body.appendChild(a);
          a.click();
          a.remove();
          io.print(`<p class="muted">Downloading ${esc(baseOf(node.path))} (${humanSize(node.size || 0)})…</p>`);
          return 0;
        }
        if (node.type === "dir" && node.s3) return io.err(`${arg} is a folder. Use cd ${arg}.`);
        if (!node.url) return io.err(`No application knows how to open ${arg}.`);
        location.href = node.url;
        return 0;
      },
    },

    history: {
      usage: "history [-c]",
      desc: "list (or clear) what you've typed",
      run(args, io) {
        if (args[0] === "-c") {
          hist.length = 0;
          saveHistory();
          return 0;
        }
        const first = Math.max(0, hist.length - 50);
        io.print(
          hist
            .slice(first)
            .map((h, i) => `<div><span class="muted">${String(first + i + 1).padStart(5)}</span>  <a class="name" href="#" data-cmd="${esc(h)}">${esc(h)}</a></div>`)
            .join(""),
        );
        return 0;
      },
    },

    clear: {
      usage: "clear",
      desc: "clear the screen (Ctrl+L)",
      run() {
        session.innerHTML = "";
        return 0;
      },
    },

    echo: {
      usage: "echo [text ...]",
      desc: "print text; $USER, $HOME, $PWD work",
      run(args, io) {
        const n = args[0] === "-n";
        io.print(`<pre class="text">${esc((n ? args.slice(1) : args).join(" ")) || " "}</pre>`);
        return 0;
      },
    },

    uptime: {
      usage: "uptime",
      desc: "how long this session has run",
      run(args, io) {
        const now = new Date().toTimeString().slice(0, 5);
        io.print(`${now}  up ${duration(Date.now() - started)}, 1 user, load averages: 0.42 0.38 0.31`);
        return 0;
      },
    },

    alias: {
      usage: "alias",
      desc: "list the aliases",
      run(args, io) {
        io.print(`<pre class="text">${Object.entries(ALIASES).map(([k, v]) => `${esc(k)}='${esc(v)}'`).join("\n")}</pre>`);
        return 0;
      },
    },

    theme: {
      usage: "theme [name | dark | light | auto | toggle]",
      desc: "list or switch color themes, and dark/light mode",
      man:
        "theme                 list every theme (* marks the current one)\n" +
        "theme ls <text>       list themes whose name or group matches\n" +
        "theme <name>          switch theme; tab completes names\n" +
        "theme dark | light    switch mode (same as mode dark | light)\n" +
        "theme auto            follow the operating system\n" +
        "theme toggle          flip between dark and light\n" +
        "theme next | prev | random\n" +
        "theme reset           the site's default theme and mode",
      async run(args, io) {
        const [first, ...more] = args;
        const sub = (first || "").toLowerCase();
        if (MODES.includes(sub)) return COMMANDS.mode.run([sub], io);

        let data;
        try {
          data = await loadThemes();
        } catch {
          return io.err("theme: couldn't load /themes.json");
        }
        const current = document.documentElement.dataset.theme;
        const mode = document.documentElement.dataset.mode || "dark";

        if (!first || sub === "list" || sub === "ls") {
          const filter = more.join(" ").toLowerCase();
          let shown = 0;
          for (const g of data.groups) {
            const rows = g.themes.filter(
              (t) => !filter || t.id.includes(filter) || t.name.toLowerCase().includes(filter) || g.label.toLowerCase().includes(filter),
            );
            if (!rows.length) continue;
            shown += rows.length;
            io.print(`<p class="theme-group">${esc(g.label)} <span class="muted">(${rows.length})</span></p>`);
            io.print(
              rows
                .map((t) => {
                  const mark = t.id === current ? `<span class="ok">*</span>` : " ";
                  const note = t.description ? `${esc(t.name)} · ${esc(t.description)}` : esc(t.name);
                  return `<div class="line">${mark} ${swatches(t[mode])}  <a class="name" href="#" data-cmd="theme ${esc(t.id)}">${esc(t.id.padEnd(20))}</a> <span class="muted">${note}</span></div>`;
                })
                .join(""),
            );
          }
          if (!shown) return io.err(`theme: nothing matches "${filter}"`);
          io.print(
            `<p class="muted">${shown} theme${shown === 1 ? "" : "s"}, shown in ${esc(mode)} mode. ` +
              `theme &lt;name&gt; switches · <a class="run" href="#" data-cmd="mode toggle">mode toggle</a> flips dark/light · theme reset for the default</p>`,
          );
          return 0;
        }

        const ids = data.list.map((t) => t.id);
        const at = Math.max(0, ids.indexOf(current));
        let pick;
        if (sub === "reset") {
          pick = CFG.defaultTheme;
          setMode(CFG.defaultMode);
        } else if (sub === "next") pick = ids[(at + 1) % ids.length];
        else if (sub === "prev") pick = ids[(at - 1 + ids.length) % ids.length];
        else if (sub === "random") pick = ids[Math.floor(Math.random() * ids.length)];
        else {
          const wanted = args.join(" ").toLowerCase();
          const hit = data.list.find((t) => t.id === wanted || t.name.toLowerCase() === wanted);
          pick = hit && hit.id;
        }
        if (!pick || !data.byId[pick]) {
          const near = ids.filter((id) => id.includes(sub)).slice(0, 8);
          return io.err(`theme: no such theme: ${args.join(" ")}` + (near.length ? `\ndid you mean: ${near.join(" ")}` : "\ntry: theme ls"));
        }
        applyTheme(pick);
        const t = data.byId[pick];
        io.print(`${swatches()}  <span class="hl">${esc(t.name)}</span> <span class="muted">(${esc(t.group)}, ${esc(document.documentElement.dataset.mode)} mode)</span>`);
        return 0;
      },
    },

    mode: {
      usage: "mode [dark | light | auto | toggle]",
      desc: "show or switch dark/light mode",
      run(args, io) {
        const want = (args[0] || "").toLowerCase();
        if (!want) {
          const pref = modePref();
          io.print(`${esc(document.documentElement.dataset.mode)}${pref === "auto" ? ` <span class="muted">(auto: following the OS)</span>` : ""}`);
          return 0;
        }
        if (!MODES.includes(want)) return io.err(`mode: unknown mode: ${args[0]}\nusage: mode [dark | light | auto | toggle]`);
        const next = want === "toggle" ? (document.documentElement.dataset.mode === "dark" ? "light" : "dark") : want;
        setMode(next);
        io.print(`${swatches()}  ${esc(document.documentElement.dataset.mode)} mode${next === "auto" ? ` <span class="muted">(following the OS)</span>` : ""}`);
        return 0;
      },
    },

    split: {
      usage: "split",
      desc: "split the window: a second shell below",
      man: "Splits the window into a top and a bottom pane. Each pane is a whole\nshell, with its own folder and scrollback. The new one opens below, in\nthe same folder. Drag the divider to give either more room, or focus it\nand use the arrow keys; double-click it to even them out. Click a pane\nto type in it. unsplit closes the pane you are in.",
      run(args, io) {
        if (panes.length > 1) return io.err("split: the window is already split. Drag the divider to resize, or run unsplit to close this pane.");
        setTimeout(openSplit, 0);
        return 0;
      },
    },

    unsplit: {
      usage: "unsplit",
      desc: "close the pane you're in",
      run(args, io) {
        if (panes.length < 2) return io.err("unsplit: the window isn't split. Run split to split it.");
        const p = pane;
        setTimeout(() => closePane(p), 0);
        return 0;
      },
    },

    neofetch: {
      usage: "neofetch",
      desc: "system info, with a logo",
      run(args, io) {
        const posts = (lookup("~/posts") || { children: [] }).children.length;
        const tagCount = (lookup("~/tags") || { children: [] }).children.length;
        const theme = document.documentElement.dataset.theme;
        const { cols, rows } = size();
        const info = [
          ["", `<span class="hl"><b>${esc(CFG.user)}</b></span>@<span class="hl"><b>${esc(CFG.host)}</b></span>`],
          ["", `<span class="muted">${"-".repeat(CFG.user.length + CFG.host.length + 1)}</span>`],
          ["OS", `macOS-ish (${esc(CFG.title)})`],
          ["Host", "a web browser"],
          ["Kernel", "Eleventy 3"],
          ["Version", `v${esc(CFG.version || "")}`],
          ["Built", esc(CFG.built || "")],
          ["Uptime", duration(Date.now() - started)],
          ["Posts", String(posts)],
          ["Tags", String(tagCount)],
          ["Shell", esc(shellName())],
          ["Terminal", `${cols}×${rows}`],
          ["Theme", `${esc(theme)} (${esc(document.documentElement.dataset.mode)})`],
          ["", swatches()],
        ];
        const dl = `<dl>${info.map(([k, v]) => `<dt>${k ? esc(k) + ":" : ""}</dt><dd>${v}</dd>`).join("")}</dl>`;
        io.print(`<div class="fetch">${bannerHtml()}${dl}</div>`);
        return 0;
      },
    },

    sudo: {
      hidden: true,
      usage: "sudo",
      desc: "",
      run(args, io) {
        return io.err(`${CFG.user} is not in the sudoers file.  This incident will be reported.`);
      },
    },
  };

  for (const name of READ_ONLY) {
    COMMANDS[name] = {
      hidden: true,
      usage: name,
      desc: "",
      run(args, io) {
        return io.err(`${name}: read-only file system. To change this blog, edit the markdown in src/ and rebuild.`);
      },
    };
  }

  /* ================================================================ *
   * Parsing and running a line
   * ================================================================ */

  /** Split a line into commands joined by && and ;, honoring quotes. */
  function parse(line) {
    const cmds = [];
    let argv = [];
    let word = null;
    const env = { USER: CFG.user, HOME: CFG.home, PWD: fullPath(cwd), OLDPWD: fullPath(oldCwd), SHELL: "/bin/" + CFG.shell, HOST: CFG.host, HOSTNAME: CFG.host };
    const expand = (s) => s.replace(/\$\{?(\w+)\}?/g, (m, k) => env[k] ?? "");
    const push = () => {
      if (word !== null) argv.push(word);
      word = null;
    };
    const end = (op) => {
      push();
      cmds.push({ argv, op });
      argv = [];
    };
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "'") {
        const j = line.indexOf("'", i + 1);
        if (j < 0) throw new Error(`${CFG.shell}: unmatched '`);
        word = (word ?? "") + line.slice(i + 1, j);
        i = j;
      } else if (ch === '"') {
        const j = line.indexOf('"', i + 1);
        if (j < 0) throw new Error(`${CFG.shell}: unmatched "`);
        word = (word ?? "") + expand(line.slice(i + 1, j));
        i = j;
      } else if (ch === "\\" && i + 1 < line.length) {
        word = (word ?? "") + line[++i];
      } else if (/\s/.test(ch)) {
        push();
      } else if (ch === "&" && line[i + 1] === "&") {
        end("&&");
        i++;
      } else if (ch === "|" && line[i + 1] === "|") {
        end("||");
        i++;
      } else if (ch === ";") {
        end(";");
      } else if (ch === "|" || ch === ">" || ch === "<") {
        throw new Error(`${CFG.shell}: ${ch === "|" ? "pipes" : "redirection"} aren't supported in this shell (yet)`);
      } else if (ch === "$") {
        const m = line.slice(i).match(/^\$\{?(\w+)\}?/);
        if (m) {
          word = (word ?? "") + (env[m[1]] ?? "");
          i += m[0].length - 1;
        } else word = (word ?? "") + ch;
      } else {
        word = (word ?? "") + ch;
      }
    }
    end(null);
    return cmds.filter((c) => c.argv.length || c.op);
  }

  function makeIO(out, ctx) {
    return {
      print(html) {
        out.insertAdjacentHTML("beforeend", html);
      },
      err(msg) {
        out.insertAdjacentHTML("beforeend", `<pre class="text err">${esc(msg)}</pre>`);
        return 1;
      },
      go(url, title, filePath) {
        ctx.url = url;
        ctx.title = title;
        ctx.file = filePath || null;
      },
    };
  }

  async function runOne(argv, io) {
    let [name, ...args] = argv;
    if (!name) return 0;
    if (ALIASES[name]) {
      const [aName, ...aArgs] = ALIASES[name].split(" ");
      name = aName;
      args = [...aArgs, ...args];
    }
    const cmd = COMMANDS[name];
    await s3Prepare(args);
    if (cmd) return (await cmd.run(args, io)) ?? 0;
    /* No auto-cd: a directory name alone doesn't move you. cd does. */
    const node = lookup(resolve(name));
    if (node && node.type === "dir") return io.err(`${CFG.shell}: ${name}: is a directory (use cd ${name})`), 126;
    if (node) return io.err(`${CFG.shell}: permission denied: ${name}`), 126;
    io.err(`${CFG.shell}: command not found: ${name}`);
    return 127;
  }

  /** History expansion: !! and !n and !-n. */
  function expandBang(line) {
    return line.replace(/(^|\s)!(!|-?\d+)(?=\s|$)/g, (m, sp, ref) => {
      const idx = ref === "!" ? hist.length - 1 : ref.startsWith("-") ? hist.length + Number(ref) : Number(ref) - 1;
      if (hist[idx] == null) throw new Error(`${CFG.shell}: no such event: ${ref}`);
      return sp + hist[idx];
    });
  }

  async function submit(raw, { record = true, push = true, replace = false } = {}) {
    let line = raw;
    let bangError = null;
    try {
      line = expandBang(raw);
    } catch (e) {
      bangError = e.message;
    }
    const out = newBlock(raw);
    const block = out.parentElement;
    if (!raw.trim()) {
      settle(block);
      return;
    }
    if (record) pushHistory(line);
    if (bangError) {
      makeIO(out, {}).err(bangError);
      settle(block);
      return;
    }
    if (line !== raw) block.querySelector(".typed").textContent = line;

    setBusy(true);
    await FS.ready;
    await S3.ready;
    const ctx = { url: null, title: null, file: null };
    const io = makeIO(out, ctx);
    try {
      if (!FS.loaded) throw new Error(`${CFG.shell}: the filesystem didn't load (is /fs.json there?)`);
      let status = 0;
      for (const { argv, op } of parse(line)) {
        status = await runOne(argv, io);
        if (op === "&&" && status !== 0) break;
        if (op === "||" && status === 0) break;
      }
    } catch (e) {
      io.err(e.message);
    }
    if (ctx.url) {
      if (push && ctx.url !== location.pathname) history.pushState({ shell: true }, "", ctx.url);
      else if (replace) history.replaceState({ shell: true }, "", ctx.url);
      document.title = ctx.title && ctx.title.includes(CFG.title) ? ctx.title : ctx.title ? `${ctx.title} · ${CFG.title}` : CFG.title;
    }
    updateTabs();
    setBusy(false);
    settle(block);
  }

  /** Type a command at the prompt, quickly, then run it. Used for clicks. */
  async function typeAndRun(cmd, opts) {
    if (busy) return;
    busy = true;
    input.value = "";
    const step = Math.max(4, Math.min(18, 320 / cmd.length));
    for (let i = 1; i <= cmd.length; i++) {
      input.value = cmd.slice(0, i);
      render(true);
      await new Promise((r) => setTimeout(r, step));
    }
    await new Promise((r) => setTimeout(r, 90));
    input.value = "";
    busy = false;
    render();
    await submit(cmd, opts);
  }

  /** The command a click on `path` stands for. */
  function commandFor(path) {
    const node = lookup(path);
    if (!node) return null;
    if (node.library) return rel(path) === "." ? "play" : `cd ${rel(path)} && play`;
    if (node.video) return `play ${rel(path)}`;
    /* ~/tags shows the tags table, as the tags page does. */
    if (node.path === "~/tags") return rel(path) === "." ? "tags" : `cd ${rel(path)} && tags`;
    if (node.type === "dir") {
      const hasFiles = node.children.some((c) => c.type !== "dir");
      const where = rel(path);
      const flags = node.path === "~" || !hasFiles ? "-l" : "-lt";
      return where === "." ? `ls ${flags}` : `cd ${where} && ls ${flags}`;
    }
    const target = follow(node) || node;
    return `cat ${rel(target.path)}`;
  }

  /* ================================================================ *
   * State: working directory, tabs, theme
   * ================================================================ */

  function setCwd(path) {
    cwd = path;
    live.dataset.cwd = path;
    live.querySelector(".ps-p").textContent = path;
  }

  function size() {
    const probe = document.createElement("span");
    probe.textContent = "M".repeat(20);
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
    screen.appendChild(probe);
    const cw = probe.getBoundingClientRect().width / 20 || 8;
    const lh = parseFloat(getComputedStyle(screen).lineHeight) || 21;
    probe.remove();
    const style = getComputedStyle(screen);
    const w = screen.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { cols: Math.max(1, Math.floor(w / cw)), rows: Math.max(1, Math.floor(screen.clientHeight / lh)) };
  }

  /* ---------- tabs: one session each, like Terminal ----------
     Every tab keeps its own scrollback, folder, address and scroll spot.
     The tabs from settings.yml open at their path the first time you visit
     them. + opens a new tab at home; those have a × to close them. A tab
     that is not showing keeps its nodes in a fragment, so players, PDFs and
     galleries come back as they were. */

  const TABS = [];
  let current = null;

  function tabOf(el) {
    return TABS.find((t) => t.el === el);
  }

  function updateTabs() {
    TABS.forEach((t) => (t === current ? t.el.setAttribute("aria-current", "page") : t.el.removeAttribute("aria-current")));
    if (current && current.own) current.label.textContent = cwd === "~" ? "~" : baseOf(cwd);
  }

  function ownTab(label) {
    const el = document.createElement("span");
    el.className = "tab tab-own";
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.innerHTML = `<span class="tab-label"></span><span class="tab-x" role="button" aria-label="Close tab" title="close tab">×</span>`;
    el.firstElementChild.textContent = label;
    tabs.insertBefore(el, tabs.querySelector(".tab-new"));
    const t = { el, label: el.firstElementChild, own: true, path: "~", frag: null };
    TABS.push(t);
    return t;
  }

  function stash(t) {
    panesEl.querySelectorAll("video").forEach((v) => v.pause());
    pane.cwd = cwd;
    pane.oldCwd = oldCwd;
    panes.forEach((p) => (p.scroll = p.screen.scrollTop));
    t.frag = document.createDocumentFragment();
    t.frag.append(...panesEl.childNodes);
    Object.assign(t, { panes, pane, split: panesEl.classList.contains("split"), url: location.pathname + location.search, title: document.title });
  }

  function switchTab(t) {
    if (!t || t === current || busy) return;
    if (current) stash(current);
    current = t;
    if (t.frag) {
      panesEl.append(t.frag);
      t.frag = null;
      panes = t.panes;
      panesEl.classList.toggle("split", t.split);
      bindPane(t.pane);
      panes.forEach((p) => (p.screen.scrollTop = p.scroll || 0));
      history.replaceState({ shell: true }, "", t.url);
      document.title = t.title;
      redrawLive();
      if (finePointer) input.focus({ preventScroll: true });
      return;
    }
    /* First visit: one pane, a fresh login, then the tab's page. */
    panesEl.replaceChildren();
    panesEl.classList.remove("split");
    const fresh = makePane("~");
    panesEl.append(fresh.screen);
    panes = [fresh];
    bindPane(fresh);
    if (t.path === "~") return restartSession({ push: false });
    session.innerHTML = `<p class="login">Last login: ${esc(loginDate(new Date()))} on ttys00${1 + Math.floor(Math.random() * 8)}</p>`;
    oldCwd = cwd;
    setCwd("~");
    updateTabs();
    screen.scrollTop = 0;
    FS.ready.then(() => {
      const cmd = t === current && commandFor(t.path);
      if (cmd) typeAndRun(cmd, { record: false, push: false, replace: true });
    });
  }

  function newTab() {
    if (busy) return;
    switchTab(ownTab("~"));
  }

  function closeTab(t) {
    if (!t || !t.own || busy) return;
    const i = TABS.indexOf(t);
    if (t === current) switchTab(TABS[i - 1] || TABS[i + 1]);
    if (t === current) return;
    TABS.splice(i, 1);
    t.frag = null;
    t.el.remove();
  }

  if (tabs) {
    for (const el of tabs.querySelectorAll(".tab")) TABS.push({ el, path: el.dataset.path, own: false, frag: null });
    /* The page that loaded belongs to the tab it highlights, or to a new one. */
    current = TABS.find((t) => t.el.hasAttribute("aria-current")) || ownTab(cwd === "~" ? "~" : baseOf(cwd));
    updateTabs();

    tabs.addEventListener("click", (e) => {
      const plus = e.target.closest(".tab-new");
      const el = e.target.closest(".tab");
      if (!plus && !el) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; /* let the browser open it */
      e.preventDefault();
      if (plus) return newTab();
      if (e.target.closest(".tab-x")) return closeTab(tabOf(el));
      switchTab(tabOf(el));
    });
    tabs.addEventListener("auxclick", (e) => {
      const el = e.target.closest(".tab-own");
      if (el && e.button === 1) closeTab(tabOf(el));
    });
    tabs.addEventListener("keydown", (e) => {
      const el = e.target.closest(".tab-own");
      if (el && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        switchTab(tabOf(el));
      }
    });
  }

  const MODES = ["dark", "light", "auto", "toggle"];
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");

  /** Themes for the `theme` command, fetched once. */
  let themeData = null;
  function loadThemes() {
    if (!themeData) {
      themeData = fetch("/themes.json")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d) => {
          d.list = d.groups.flatMap((g) => g.themes.map((t) => Object.assign(t, { group: g.label })));
          d.byId = Object.fromEntries(d.list.map((t) => [t.id, t]));
          return d;
        })
        .catch((e) => {
          themeData = null;
          throw e;
        });
    }
    return themeData;
  }

  /** The stored preference: dark, light or auto. */
  function modePref() {
    const m = store.get("mode", CFG.defaultMode);
    return m === "dark" || m === "light" || m === "auto" ? m : "dark";
  }

  function syncThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  }

  function setMode(pref) {
    store.set("mode", pref);
    document.documentElement.dataset.mode = pref === "auto" ? (darkQuery.matches ? "dark" : "light") : pref;
    syncThemeColor();
  }

  darkQuery.addEventListener("change", () => {
    if (modePref() === "auto") setMode("auto");
  });

  function applyTheme(name) {
    document.documentElement.dataset.theme = name;
    store.set("theme", name);
    syncThemeColor();
  }

  /* ================================================================ *
   * The prompt line
   * ================================================================ */

  function render(typing) {
    const v = input.value;
    const s = typing ? v.length : input.selectionStart ?? v.length;
    const at = v.slice(s, s + 1);
    view.innerHTML = esc(v.slice(0, s)) + `<span class="cursor">${at ? esc(at) : " "}</span>` + esc(v.slice(s + 1));
  }

  const hist = (() => {
    try {
      return JSON.parse(store.get("history", "[]")) || [];
    } catch {
      return [];
    }
  })();
  let hIdx = hist.length;
  let draft = "";

  function saveHistory() {
    store.set("history", JSON.stringify(hist.slice(-500)));
    hIdx = hist.length;
  }

  function pushHistory(line) {
    if (line.trim() && hist[hist.length - 1] !== line) hist.push(line);
    saveHistory();
  }

  function setInput(value, caret = value.length) {
    input.value = value;
    input.setSelectionRange(caret, caret);
    render();
  }

  /* ---------- tab completion ---------- */

  let lastTab = null;
  let themeIds = [];

  function complete() {
    const v = input.value;
    const s = input.selectionStart ?? v.length;
    const before = v.slice(0, s);
    const word = before.match(/(\S*)$/)[1];
    const start = s - word.length;
    const lead = before.slice(0, start);
    const isCmd = /^\s*$/.test(lead) || /(&&|;|\|\|)\s*$/.test(lead);
    const cmdName = lead.trim().split(/\s+/).pop() === "" ? "" : lead.split(/&&|;|\|\|/).pop().trim().split(/\s+/)[0];

    let candidates = [];
    if (isCmd && !word.includes("/") && !word.startsWith("~") && !word.startsWith(".")) {
      candidates = [...Object.keys(COMMANDS).filter((n) => !COMMANDS[n].hidden), ...Object.keys(ALIASES)]
        .filter((n) => n.startsWith(word))
        .sort()
        .map((n) => ({ value: n, show: n, dir: false }));
    } else if (cmdName === "theme" || cmdName === "mode") {
      const names = cmdName === "mode" ? MODES : [...MODES, "list", "reset", "next", "prev", "random"];
      if (cmdName === "theme") {
        if (!themeData) loadThemes().catch(() => {});
        else themeData.then((d) => (themeIds = d.list.map((t) => t.id)));
      }
      candidates = [...names, ...(cmdName === "theme" ? themeIds : [])]
        .filter((n) => n.startsWith(word))
        .sort()
        .map((n) => ({ value: n, show: n, dir: false }));
    } else if (cmdName === "man") {
      candidates = Object.keys(COMMANDS).filter((n) => !COMMANDS[n].hidden && n.startsWith(word)).map((n) => ({ value: n, show: n, dir: false }));
    } else {
      if (word === "~") {
        candidates = [{ value: "~/", show: "~/", dir: true }];
      } else {
        const slash = word.lastIndexOf("/");
        const dirPart = slash >= 0 ? word.slice(0, slash + 1) : "";
        const basePart = word.slice(slash + 1);
        const dir = lookup(resolve(dirPart || ".", cwd));
        if (dir && dir.type === "dir") {
          const dirsOnly = cmdName === "cd" || (isCmd && !cmdName);
          candidates = dir.children
            .filter((c) => baseOf(c.path).startsWith(basePart))
            .filter((c) => basePart.startsWith(".") || !isHidden(c))
            .filter((c) => !dirsOnly || c.type === "dir")
            .sort((a, b) => baseOf(a.path).localeCompare(baseOf(b.path)))
            .map((c) => ({ value: dirPart + baseOf(c.path) + (c.type === "dir" ? "/" : ""), show: baseOf(c.path) + (c.type === "dir" ? "/" : ""), dir: c.type === "dir", node: c }));
        }
      }
    }

    if (!candidates.length) {
      lastTab = v;
      return;
    }
    const replace = (text) => setInput(v.slice(0, start) + text + v.slice(s), start + text.length);
    if (candidates.length === 1) {
      const c = candidates[0];
      replace(c.value + (c.dir ? "" : " "));
      lastTab = null;
      return;
    }
    let prefix = candidates[0].value;
    for (const c of candidates) while (!c.value.startsWith(prefix)) prefix = prefix.slice(0, -1);
    if (prefix.length > word.length) {
      replace(prefix);
      lastTab = input.value;
      return;
    }
    if (lastTab === v) {
      const out = newBlock(v);
      out.innerHTML = `<div class="ls-c">${candidates
        .map((c) => (c.node ? nameLink(c.node, c.show) : `<span class="${COMMANDS[c.value] ? "c-gr" : ""}">${esc(c.show)}</span>`))
        .join("")}</div>`;
      settle(out.parentElement);
      lastTab = null;
    } else {
      lastTab = v;
    }
  }

  /* ---------- keys ---------- */

  function onPromptKey(e) {
    if (busy) {
      e.preventDefault();
      return;
    }
    const v = input.value;
    const s = input.selectionStart ?? v.length;
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;

    if (e.key === "Enter") {
      e.preventDefault();
      setInput("");
      hIdx = hist.length;
      submit(v);
    } else if (e.key === "Tab") {
      e.preventDefault();
      const word = (input.value.slice(0, input.selectionStart ?? input.value.length).match(/(\S*)$/) || ["", ""])[1];
      const dirPart = word.slice(0, word.lastIndexOf("/") + 1);
      const path = resolve(dirPart || ".", cwd);
      if (isS3(path)) s3Ensure(path).then(complete);
      else complete();
      return;
    } else if (e.key === "ArrowUp" || (ctrl && e.key === "p")) {
      e.preventDefault();
      if (hIdx === hist.length) draft = v;
      if (hIdx > 0) setInput(hist[--hIdx]);
    } else if (e.key === "ArrowDown" || (ctrl && e.key === "n")) {
      e.preventDefault();
      if (hIdx < hist.length) {
        hIdx++;
        setInput(hIdx === hist.length ? draft : hist[hIdx]);
      }
    } else if (ctrl && e.key === "l") {
      e.preventDefault();
      session.innerHTML = "";
      screen.scrollTop = 0;
    } else if (ctrl && e.key === "c") {
      if (input.selectionStart !== input.selectionEnd) return; // let copy work
      e.preventDefault();
      newBlock(v + "^C");
      setInput("");
      hIdx = hist.length;
      settle(session.lastElementChild);
    } else if (ctrl && e.key === "a") {
      e.preventDefault();
      setInput(v, 0);
    } else if (ctrl && e.key === "e") {
      e.preventDefault();
      setInput(v, v.length);
    } else if (ctrl && e.key === "u") {
      e.preventDefault();
      setInput(v.slice(s), 0);
    } else if (ctrl && e.key === "k") {
      e.preventDefault();
      setInput(v.slice(0, s), s);
    } else if (ctrl && e.key === "w") {
      e.preventDefault();
      const cut = v.slice(0, s).replace(/\S+\s*$/, "");
      setInput(cut + v.slice(s), cut.length);
    }
    lastTab = e.key === "Tab" ? lastTab : null;
    requestAnimationFrame(() => render());
  }

  document.addEventListener("selectionchange", () => {
    if (document.activeElement === input) render();
  });

  /* Typing anywhere goes to the prompt. */
  document.addEventListener("keydown", (e) => {
    if (e.target === input) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input, textarea, [contenteditable], th[aria-sort], .ig, .pdf, .vplayer, .vlib")) return;
    if (e.key.length === 1 || e.key === "ArrowUp" || e.key === "Tab" && e.target === document.body) {
      input.focus({ preventScroll: true });
    }
  });

  /* ---------- panes ---------- */

  let pane = { screen, session, live, input, view, cwd, oldCwd };
  let panes = [pane];

  /** Listen on one pane: its prompt keys, and clicks that focus it. */
  function wirePane(p) {
    p.input.addEventListener("keydown", onPromptKey);
    p.input.addEventListener("input", () => render());
    p.input.addEventListener("focus", () => {
      if (p !== pane && !focusPane(p)) return;
      p.live.classList.add("focused");
    });
    p.input.addEventListener("blur", () => p.live.classList.remove("focused"));
    /* A click in a pane focuses it first, so a link runs where it was clicked. */
    p.screen.addEventListener("click", (e) => {
      if (p !== pane && !focusPane(p)) return;
      if (e.target.closest("a, button, input, th[aria-sort], .ig, .imgcat, .pdf, .vplayer, .vlib, iframe")) return;
      const sel = window.getSelection();
      if (sel && String(sel).length) return;
      input.focus({ preventScroll: true });
    }, true);
    paneObserver.observe(p.session, { childList: true, subtree: true });
  }

  /** Make p the focused pane. Not while a command runs. */
  function focusPane(p) {
    if (p === pane) return true;
    if (busy) {
      input.focus({ preventScroll: true });
      return false;
    }
    pane.cwd = cwd;
    pane.oldCwd = oldCwd;
    bindPane(p);
    return true;
  }

  function bindPane(p) {
    pane = p;
    ({ screen, session, live, input, view } = p);
    cwd = p.cwd;
    oldCwd = p.oldCwd;
    panes.forEach((q) => q.screen.classList.toggle("active", q === p));
    updateTabs();
    render();
  }

  function makePane(dir) {
    const el = document.createElement("main");
    el.className = "screen";
    el.innerHTML =
      `<div class="session" role="log" aria-label="Terminal output"></div>` +
      `<div class="line live" data-cwd="${esc(dir)}">${promptHtml(dir)} <span class="view" aria-hidden="true"><span class="cursor"> </span></span>` +
      `<input class="cmd-input" type="text" aria-label="Command" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></div>`;
    const p = { screen: el, session: el.firstElementChild, live: el.lastElementChild, input: el.querySelector("input"), view: el.querySelector(".view"), cwd: dir, oldCwd: dir };
    wirePane(p);
    return p;
  }

  /* The divider: drag it, or focus it and use the arrow keys. Double-click
     puts it back in the middle. The split remembers where you left it. */
  const SPLIT_MIN = 12;
  function setSplit(pct) {
    pct = Math.min(100 - SPLIT_MIN, Math.max(SPLIT_MIN, Math.round(pct)));
    if (panes.length > 1) {
      panes[0].screen.style.flex = `0 0 calc(${pct}% - 4px)`;
      const d = panesEl.querySelector(".divider");
      if (d) d.setAttribute("aria-valuenow", String(pct));
    }
    store.set("split", String(pct));
  }

  function makeDivider() {
    const d = document.createElement("div");
    d.className = "divider";
    d.tabIndex = 0;
    d.title = "drag to resize; double-click to even out";
    Object.entries({ role: "separator", "aria-orientation": "horizontal", "aria-label": "Resize panes", "aria-valuemin": SPLIT_MIN, "aria-valuemax": 100 - SPLIT_MIN }).forEach(([k, v]) => d.setAttribute(k, v));
    d.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      d.setPointerCapture(e.pointerId);
      d.classList.add("dragging");
      document.documentElement.classList.add("dragging-panes");
    });
    d.addEventListener("pointermove", (e) => {
      if (!d.hasPointerCapture(e.pointerId)) return;
      const r = panesEl.getBoundingClientRect();
      setSplit(((e.clientY - r.top) / r.height) * 100);
    });
    const stop = () => {
      d.classList.remove("dragging");
      document.documentElement.classList.remove("dragging-panes");
    };
    d.addEventListener("pointerup", stop);
    d.addEventListener("lostpointercapture", stop);
    d.addEventListener("dblclick", () => setSplit(50));
    d.addEventListener("keydown", (e) => {
      const now = Number(d.getAttribute("aria-valuenow")) || 50;
      const step = e.shiftKey ? 10 : 5;
      if (e.key === "ArrowUp") setSplit(now - step);
      else if (e.key === "ArrowDown") setSplit(now + step);
      else if (e.key === "Home") setSplit(SPLIT_MIN);
      else if (e.key === "End") setSplit(100 - SPLIT_MIN);
      else return;
      e.preventDefault();
    });
    return d;
  }

  /** Split the window: a new shell below, in the same folder. */
  function openSplit() {
    if (panes.length > 1 || busy) return;
    pane.cwd = cwd;
    pane.oldCwd = oldCwd;
    const p = makePane(cwd);
    panesEl.append(makeDivider(), p.screen);
    panes.push(p);
    panesEl.classList.add("split");
    setSplit(Number(store.get("split", "50")) || 50);
    bindPane(p);
    input.focus({ preventScroll: true });
  }

  /** Close a pane; the other one fills the window. */
  function closePane(p) {
    if (panes.length < 2 || busy) return;
    const keep = panes.find((q) => q !== p);
    p.screen.querySelectorAll("video").forEach((v) => v.pause());
    p.screen.remove();
    panesEl.querySelector(".divider")?.remove();
    panes = [keep];
    panesEl.classList.remove("split");
    keep.screen.style.flex = "";
    if (p === pane) bindPane(keep);
    keep.screen.classList.remove("active");
    input.focus({ preventScroll: true });
  }

  wirePane(pane);

  /* ================================================================ *
   * Image grids (the imageGrid shortcode)
   *
   * Everything is found relative to the <figure class="ig">, never by id,
   * so a post `cat`ed twice gets two working grids.
   * ================================================================ */

  function gallery(el, action, index) {
    const fig = el.closest(".ig");
    if (!fig) return;
    const thumbs = [...fig.querySelectorAll(".ig-thumb")].sort((a, b) => a.dataset.index - b.dataset.index);
    const grid = fig.querySelector(".ig-grid");
    const view = fig.querySelector(".ig-view");
    const full = fig.querySelector(".ig-full");
    const show = (i) => {
      const n = thumbs.length;
      const at = ((i % n) + n) % n;
      const img = thumbs[at].querySelector("img");
      fig.dataset.at = String(at);
      full.src = thumbs[at].href;
      full.alt = img.alt;
      fig.querySelector(".ig-text").textContent = img.alt;
      fig.querySelector(".ig-count").textContent = `[${at + 1}/${n}]`;
    };
    const at = Number(fig.dataset.at) || 0;
    if (action === "open") {
      show(index);
      grid.hidden = true;
      view.hidden = false;
      view.focus({ preventScroll: true });
    } else if (action === "close") {
      view.hidden = true;
      grid.hidden = false;
      thumbs[at] && thumbs[at].focus({ preventScroll: true });
    } else if (action === "next") show(at + 1);
    else if (action === "prev") show(at - 1);
  }

  document.addEventListener("keydown", (e) => {
    const view = e.target.closest && e.target.closest(".ig-view");
    if (!view || view.hidden) return;
    const map = { ArrowRight: "next", ArrowLeft: "prev", Escape: "close" };
    if (map[e.key]) {
      e.preventDefault();
      e.stopPropagation();
      gallery(view, map[e.key]);
    }
  }, true);

  /* ================================================================ *
   * Sortable tables: click a header, click again to reverse. Numbers
   * sort as numbers. Headers carry aria-sort from the build.
   * ================================================================ */

  function sortTable(th) {
    const table = th.closest("table");
    const body = table && table.tBodies[0];
    if (!body) return;
    const headers = [...th.parentElement.children];
    const col = headers.indexOf(th);
    const asc = th.getAttribute("aria-sort") !== "ascending";
    headers.forEach((h) => h.setAttribute("aria-sort", "none"));
    th.setAttribute("aria-sort", asc ? "ascending" : "descending");
    const text = (row) => (row.cells[col] ? row.cells[col].textContent.trim() : "");
    const isNum = (v) => v !== "" && !Number.isNaN(Number(v.replace(/^\+/, "")));
    const rows = [...body.rows];
    rows.sort((x, y) => {
      const a = text(x);
      const b = text(y);
      const d = isNum(a) && isNum(b) ? Number(a) - Number(b) : a.localeCompare(b);
      return asc ? d : -d;
    });
    rows.forEach((r) => body.appendChild(r));
  }

  document.addEventListener("click", (e) => {
    const th = e.target.closest(".md th[aria-sort]");
    if (th) sortTable(th);
  });
  document.addEventListener("keydown", (e) => {
    const th = e.target.closest && e.target.closest(".md th[aria-sort]");
    if (th && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      sortTable(th);
    }
  });

  /* ================================================================ *
   * Clicks: links become commands
   * ================================================================ */

  document.addEventListener("click", async (e) => {
    const pdfBtn = e.target.closest("[data-pdf]");
    if (pdfBtn) {
      zoomPdf(pdfBtn.closest("figure.pdf"), pdfBtn.dataset.pdf === "in" ? 1 : -1);
      return;
    }
    const igEl = e.target.closest("[data-ig-action]");
    if (igEl && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      gallery(igEl, igEl.dataset.igAction, Number(igEl.dataset.index) || 0);
      return;
    }

    const copy = e.target.closest("button.copy");
    if (copy) {
      const code = copy.closest("figure").querySelector("pre").innerText;
      navigator.clipboard?.writeText(code).then(() => {
        copy.textContent = "[copied]";
        setTimeout(() => (copy.textContent = "[copy]"), 1400);
      });
      return;
    }

    const light = e.target.closest(".light");
    if (light) {
      const action = light.dataset.action;
      if (action === "close") restartSession();
      if (action === "mode") setMode(document.documentElement.dataset.mode === "dark" ? "light" : "dark");
      if (action === "zoom") toggleZoom();
      return;
    }

    const cmdEl = e.target.closest("[data-cmd]");
    if (cmdEl) {
      e.preventDefault();
      typeAndRun(cmdEl.dataset.cmd);
      return;
    }

    const a = e.target.closest("a[href]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target === "_blank" || a.hasAttribute("download") || a.origin !== location.origin) return;

    /* In-page anchors (footnotes): scroll within the output they sit in.
       The same post can be in the scrollback twice, so ids repeat. A name
       with data-path and no page of its own (an S3 bucket, an image folder)
       has href="#" too, but it is a path to run, so it falls through. */
    if ((a.getAttribute("href") || "").startsWith("#") && !a.dataset.path) {
      e.preventDefault();
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      const scope = a.closest(".output") || document;
      const target = scope.querySelector(`[id="${CSS.escape(id)}"]`) || document.getElementById(id);
      if (target) target.scrollIntoView({ block: "center" });
      return;
    }
    e.preventDefault();
    await FS.ready;
    let path = a.dataset.path;
    if (!path) {
      const node = FS.byUrl.get(a.pathname) || FS.byUrl.get(a.pathname.replace(/\/?$/, "/"));
      path = node && node.path;
    }
    const cmd = path && commandFor(path);
    if (!FS.loaded || !cmd) {
      location.href = a.href;
      return;
    }
    typeAndRun(cmd);
  });

  document.querySelector(".titlebar").addEventListener("dblclick", (e) => {
    if (!e.target.closest(".lights")) toggleZoom();
  });

  function toggleZoom() {
    const on = document.documentElement.classList.toggle("zoomed");
    store.set("zoom", on ? "1" : "0");
  }

  /* ================================================================ *
   * Session: restart
   * ================================================================ */

  /* A page can hold a command's output drawn at build time, in an element
     with data-live="<command>". Once the shell is up, run the command there
     so the output fits this screen, and again when the window resizes. */
  async function redrawLive(root = session) {
    await FS.ready;
    for (const el of root.querySelectorAll("[data-live]")) {
      const out = document.createElement("div");
      try {
        await runOne(el.dataset.live.split(" "), makeIO(out, {}));
        el.replaceChildren(...out.childNodes);
      } catch {}
    }
  }
  let liveTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => redrawLive(), 150);
  });

  /* A new session: a clean screen showing the home page, as a fresh
     Terminal window would. The red light lands here. */
  function restartSession({ push = true } = {}) {
    if (panes.length > 1) closePane(panes.find((q) => q !== pane));
    session.innerHTML = `<p class="login">Last login: ${esc(loginDate(new Date()))} on ttys00${1 + Math.floor(Math.random() * 8)}</p>`;
    const login = session.firstElementChild;
    oldCwd = cwd;
    setCwd("~");
    updateTabs();
    setBusy(false);
    screen.scrollTop = 0;
    if (location.pathname !== "/") history[push ? "pushState" : "replaceState"]({ shell: true }, "", "/");
    document.title = CFG.title;
    fetchPage("/")
      .then((doc) => {
        if (!login.isConnected) return;
        const nodes = [...doc.querySelectorAll("#session > *")].filter((n) => n.id !== "last-login");
        login.after(...nodes.map((n) => document.importNode(n, true)));
        redrawLive();
        screen.scrollTop = 0;
      })
      .catch(() => {});
  }

  /* Back and forward replay the page as a command. */
  window.addEventListener("popstate", async () => {
    await FS.ready;
    const node = FS.byUrl.get(location.pathname);
    if (!node) {
      location.reload();
      return;
    }
    const cmd = commandFor(node.path);
    if (cmd) typeAndRun(cmd, { record: false, push: false });
  });

  /* ================================================================ *
   * Start
   * ================================================================ */

  (() => {
    const loginEl = $("last-login");
    const prev = store.get("lastLogin", null);
    const tty = store.get("tty", String(1 + Math.floor(Math.random() * 8)));
    store.set("tty", tty);
    if (loginEl) loginEl.textContent = `Last login: ${loginDate(prev ? new Date(prev) : new Date())} on ttys00${tty}`;
    store.set("lastLogin", new Date().toISOString());

    /* 404: show what was actually asked for. */
    const missing = $("missing");
    if (missing) {
      missing.textContent = location.pathname;
      const typed = missing.closest(".cmd").querySelector(".typed");
      if (typed) typed.textContent = `cd ${location.pathname}`;
    }

    session.querySelectorAll("figure.pdf").forEach(mountPdf);
    session.querySelectorAll(".vlib").forEach(mountLibrary);
    session.querySelectorAll(".vplayer").forEach(mountPlayer);
    redrawLive();
    history.replaceState({ shell: true }, "", location.href);
    syncThemeColor();
    FS.ready.then(() => setTimeout(() => loadThemes().then((d) => (themeIds = d.list.map((t) => t.id))).catch(() => {}), 300));
    render();
    if (finePointer) input.focus({ preventScroll: true });
    if (location.hash) {
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) target.scrollIntoView();
    }
  })();
})();
