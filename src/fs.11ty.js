import { readdirSync, readFileSync, statSync } from "node:fs";
import { titleOf } from "../lib/videos.js";

/*
 * /fs.json — the virtual filesystem the shell in js/shell.js walks.
 *
 *   ~/                     home (index)
 *   ~/about.md             any page with `fsPath` in its front matter
 *   ~/posts/<slug>.md      every post
 *   ~/tags/<tag>/<slug>.md symlinks back to the posts
 *   ~/images/<ig-file>/  one directory per src/_data/ig-*.yml gallery
 *   ~/videos/<name>.mp4    every video in src/static/videos
 *   ~/files/<name>.pdf     every PDF in src/static/files
 *   ~/feed.xml             the Atom feed
 *   ~/.<shell>rc            generated, for the curious
 *
 * Every file carries its raw markdown as `text`, so `grep`, `head`
 * and `wc` work without fetching anything.
 */

const stripFrontMatter = (src) => src.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

export const data = {
  permalink: "/fs.json",
  eleventyExcludeFromCollections: true,
};

export function render(data) {
  const { collections, site, themes } = data;
  const slug = (s) => this.slugify(s);
  const entries = [];
  const newest = (items) => items.reduce((d, i) => (i.date > d ? i.date : d), new Date(0));
  const posts = collections.posts || [];
  const files = (collections.all || []).filter((i) => i.data.fsPath);

  entries.push({ path: "~", type: "dir", url: "/", date: newest(files) });
  entries.push({ path: "~/posts", type: "dir", url: "/posts/", date: newest(posts) });

  for (const item of files) {
    let raw = "";
    try {
      raw = stripFrontMatter(readFileSync(item.inputPath, "utf8"));
    } catch {}
    entries.push({
      path: item.data.fsPath,
      type: "file",
      url: item.url,
      title: item.data.title || "",
      description: item.data.description || "",
      date: item.date,
      size: item.data.fileSize,
      tags: (item.data.tags || []).filter((t) => t !== "posts"),
      text: raw,
    });
  }

  const tagNames = collections.tagList || [];
  entries.push({ path: "~/tags", type: "dir", url: "/tags/", date: newest(posts) });
  for (const tag of tagNames) {
    const items = collections[tag] || [];
    const dir = `~/tags/${slug(tag)}`;
    entries.push({ path: dir, type: "dir", url: `/tags/${slug(tag)}/`, date: newest(items) });
    for (const item of items) {
      const name = item.data.fsPath.split("/").pop();
      entries.push({
        path: `${dir}/${name}`,
        type: "link",
        target: item.data.fsPath,
        rel: `../../posts/${name}`,
        date: item.date,
      });
    }
  }

  /* Galleries: every ig-*.yml data file becomes a directory of images.
     `cat` prints one inline; `open` loads the full image. */
  const galleries = Object.keys(data).filter((k) => k.startsWith("ig-") && Array.isArray(data[k])).sort();
  if (galleries.length) {
    const built = new Date();
    entries.push({ path: "~/images", type: "dir", date: built });
    for (const g of galleries) {
      entries.push({ path: `~/images/${g}`, type: "dir", date: built });
      data[g].forEach((img, i) => {
        const ext = (String(img.src).match(/\.(\w{3,4})(?:\?|#|$)/) || [, "jpg"])[1].toLowerCase();
        const base = slug(img.name || `photo-${i + 1}`);
        entries.push({
          path: `~/images/${g}/${base}.${ext}`,
          type: "file",
          image: img.src,
          title: img.description || "",
          date: built,
        });
      });
    }
  }

  /* Videos: src/static/videos, served at /videos/<name>. The folder's page,
     /videos/, is the library; `play` shows the same thing at the prompt. */
  const videos = data.localVideos || [];
  if (videos.length) {
    const meta = data.videoMeta || {};
    entries.push({ path: "~/videos", type: "dir", url: "/videos/", library: true, date: newest(videos) });
    for (const v of videos) {
      const m = meta[v.name] || {};
      entries.push({
        path: `~/videos/${v.name}`,
        type: "file",
        url: v.url,
        video: true,
        size: v.size,
        date: v.date,
        title: m.title || titleOf(v.name),
        description: m.description || "",
      });
    }
  }

  /* Files: every PDF in src/static/files, served at /files/<name>. */
  let pdfs = [];
  try {
    pdfs = readdirSync("src/static/files").filter((n) => /\.pdf$/i.test(n)).sort();
  } catch {}
  if (pdfs.length) {
    const stats = pdfs.map((n) => statSync(`src/static/files/${n}`));
    entries.push({ path: "~/files", type: "dir", date: stats.reduce((d, s) => (s.mtime > d ? s.mtime : d), new Date(0)) });
    pdfs.forEach((n, i) => {
      entries.push({ path: `~/files/${n}`, type: "file", url: `/files/${n}`, pdf: true, size: stats[i].size, date: stats[i].mtime, title: "" });
    });
  }

  entries.push({
    path: "~/feed.xml",
    type: "file",
    url: "/feed.xml",
    title: "Atom feed",
    date: newest(posts),
    size: posts.reduce((n, p) => n + (p.data.fileSize || 0), 600),
    fetchText: true,
  });

  const rcPath = `~/.${site.shell || "sh"}rc`;
  const rc = [
    `# ${rcPath} for ${site.host}`,
    ``,
    `# this blog is built with Eleventy`,
    `alias ll='ls -l'`,
    `alias la='ls -la'`,
    `alias l='ls'`,
    `alias ..='cd ..'`,
    `alias less='cat'`,
    `alias more='cat'`,
    `alias search='grep -i'`,
    `alias tags='ls ~/tags'`,
    ``,
    `# ${themes.count} color themes, light and dark: run \`theme\` and \`mode\``,
    ``,
  ].join("\n");
  entries.push({ path: rcPath, type: "file", title: "", date: newest(files), size: rc.length, text: rc });

  return JSON.stringify({ home: site.home, entries });
}
