import { statSync } from "node:fs";

/* Computed for every template. */
export default {
  /* What `ls -l` shows as the file size. */
  fileSize: (data) => {
    try {
      return statSync(data.page.inputPath).size;
    } catch {
      return 0;
    }
  },

  /* The working directory the page's prompt shows: front-matter `cwd`,
     else the directory of the page's own file, else home. */
  here: (data) => {
    if (data.cwd) return data.cwd;
    if (data.fsPath) return data.fsPath.split("/").slice(0, -1).join("/") || "~";
    return "~";
  },

  /* Which tab is highlighted: the page's own file if it has a tab,
     else the deepest tab directory containing the working directory. */
  activeTab: (data) => {
    const tabs = (data.site && data.site.tabs) || [];
    const fsPath = data.fsPath;
    const here = data.cwd || (fsPath ? fsPath.split("/").slice(0, -1).join("/") || "~" : "~");
    if (fsPath && tabs.some((t) => t.path === fsPath)) return fsPath;
    let best = "";
    for (const t of tabs) {
      if (here === t.path || here.startsWith(t.path + "/")) {
        if (t.path.length > best.length) best = t.path;
      }
    }
    return best;
  },
};
