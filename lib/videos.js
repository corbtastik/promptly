import { readdirSync, statSync } from "node:fs";

/* Shared by src/_data/localVideos.js and src/fs.11ty.js. */

export const VIDEO_FILE = /\.(mp4|m4v|webm|mov|ogv)$/i;

/** "mandelbrot-zoom.mp4" -> "Mandelbrot zoom" */
export const titleOf = (name) => {
  const t = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** The videos in a folder, by name. */
export function listVideos(dir = "src/static/videos") {
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => VIDEO_FILE.test(n)).sort();
  } catch {
    return [];
  }
  return names.map((name) => {
    const st = statSync(`${dir}/${name}`);
    return { name, url: `/videos/${name}`, size: st.size, date: st.mtime };
  });
}
