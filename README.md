# promptly

A blog that looks and works like a macOS terminal. It's built with
[Eleventy](https://www.11ty.dev/).

**Demo: [promptly-blog.web.app](https://promptly-blog.web.app)**

Each page sits in a terminal window with traffic lights, tabs and a colored prompt.
The prompt at the bottom is live. Type a command, or click a link and watch it type
one for you.

```
corbs@promptly:~|⇒ posts
corbs@promptly:~|⇒ cat posts/hello-world.md
corbs@promptly:~|⇒ find eleventy
```

## Quick start

```bash
npm install
npm start       # http://localhost:8080, rebuilds on save
npm run build   # writes _site/
npm run deploy  # builds, then deploys to Firebase Hosting
```

## How it works

Every page is plain static HTML: one command and its output. The pages work with
JavaScript off, and search engines can read them. `js/shell.js` makes the prompt live.

- The shell loads `/fs.json`. This is a virtual filesystem built from your content.
  `ls`, `cd`, `tree`, `find`, `grep`, `head` and `wc` run in the browser with no
  more requests.
- `cat` fetches the real page and adds its output to the screen. It also moves the
  address bar to that page, so you can share or reload it. Back and forward replay
  the command.
- A click on a link types the matching command and runs it. Files get `cat`.
  Folders get `cd` and `ls`.

| Page | Path in the shell | What it shows |
|------|-------------------|---------------|
| `/` | `~` | banner, welcome message, `ls -lt posts` |
| `/posts/` | `~/posts` | `ls -lt` |
| `/posts/<slug>/` | `~/posts/<slug>.md` | `cat <slug>.md` |
| `/tags/` | `~/tags` | `ls -l` |
| `/tags/<tag>/` | `~/tags/<tag>` (links to the posts) | `ls -l` |
| `/about/` | `~/about.md` | `cat about.md` |
| `/demo/` | `~/demo.md` | every feature on one page |
| — | `~/images/<gallery>/` | one folder per gallery; `cat` a photo to see it |
| `/feed.xml` | `~/feed.xml` | the Atom feed |

## Where things live

```
src/
├── posts/              one markdown file per post
├── about.md            a page in ~ (any page with `fsPath` joins the filesystem)
├── demo.md             the demo page
├── index.njk           home: banner, welcome message, post list
├── posts.njk tags.njk tag.njk 404.njk feed.njk
├── fs.11ty.js          builds /fs.json
├── _data/
│   ├── terminalThemes.json   terminal color profiles, dark and light
│   ├── palettes.json         solo's 67 palettes, unchanged
│   ├── ig-*.yml              image galleries (also ~/images in the shell)
│   ├── videos.yml            video embeds
│   ├── themes.js             merges them into 75 themes
│   └── eleventyComputed.js   working folder, file size, active tab
├── _includes/
│   ├── layouts/terminal.njk  the window: title bar, tabs, screen, prompt
│   ├── layouts/file.njk      `cat` output with a bat-style header
│   ├── partials/macros.njk   prompt, command block, ls rows
│   └── css/                  terminal, markdown, syntax and image grid styles
├── css/main.njk        builds the theme CSS from themes.js
├── themes.11ty.js      builds /themes.json for the `theme` command
├── js/shell.js         the live shell
└── static/             copied to the site root
```

`extensions/s3/` holds the S3 browser extension. See below.

## Writing a post

```yaml
---
title: Hello, world
description: Shown in the feed and in the posts table.
date: 2026-12-29
tags: [meta]
---
```

Put the file in `src/posts/`. Each tag becomes a folder under `~/tags`. To place a
page somewhere else in the filesystem, give it `fsPath`, `layout: layouts/file.njk`
and a `permalink`. `about.md` shows how.

## Settings

Settings live in `settings.yml` at the project root. Run `settings` in the shell to
see them all.

| Key | What it sets |
|-----|--------------|
| `title` | the blog title: window title bar, browser tab, feed |
| `user`, `host`, `home` | what the prompt and `pwd` show |
| `shell`, `shellVersion` | the shell name in errors, `help` and `neofetch` |
| `banner`, `bannerFont` | the banner on the home page and in `neofetch`; any [figlet](https://github.com/patorjk/figlet.js) font |
| `bannerEffect` | the banner's color effect: `plasma` (slow, blurred color blobs) or `none` for plain |
| `motd` | lines under the banner; text in backticks becomes a clickable command |
| `theme` | the default color theme (run `theme` to list all 75) |
| `mode` | `dark`, `light` or `auto` (follow the OS) |
| `zoom` | `true` starts the window filling the browser, as if the green light were on |
| `extensions` | optional features, each off until set to `true`; `s3` is the S3 browser below |
| `tabs` | the tab bar; each tab has a `path` in the shell and a `url`. Each tab is its own session, and `+` opens another at home |
| `font` | the font stack and an optional Google Fonts URL |
| `url` | the site's address, used in the feed |

## Commands

Run `help` to list them all and `man <command>` to learn one:

`ls cd pwd cat head wc grep find tree open history clear echo uptime alias theme mode
posts tags settings play split unsplit neofetch`

The shell also has aliases (`ll`, `la`, `less`, `..`), `&&`, `||` and `;`, `!!` and
`!n`, `$VARS` and `*` globs. To change folders, use `cd`.

- `posts` draws a table of every post: title, summary and date.
- `split` splits the window into a top and a bottom shell. Drag the divider to
  resize them. `unsplit` closes the pane you are in.
- `tags` draws a table of every tag and the posts that carry it.
- `settings` draws `settings.yml` as a table: each setting, its value and what it
  is for. The summary is the comment after the key in `settings.yml`.
- `find <words>` searches the whole blog. It looks at names, titles, tags,
  descriptions and contents. Case doesn't matter, and every word must match. Quote
  a phrase to match it whole. Name and title hits come first. `find ~/posts theme`
  searches one folder. `search` does the same thing.
- `find` with only paths, or with `-name` or `-type`, works like the classic find.
- `play ~/videos` shows a folder's videos, and `play clip.mp4` plays one.
- `open photo.jpg` shows the photo inline, and `cat guide.pdf` shows the PDF.
  `open about.md` loads the real page.

Keys: `↑` and `↓` for history (kept between visits), `Tab` to complete (twice to
list), and `Ctrl+L`, `Ctrl+C`, `Ctrl+A`, `Ctrl+E`, `Ctrl+U`, `Ctrl+K`,
`Ctrl+W`.

The traffic lights work. Red opens a new session at the home page. Yellow flips
between dark and light. Green zooms the window to fill the browser. A double-click
on the title bar zooms too. The window starts zoomed; set `zoom: false` in
`settings.yml` to start it as a window. The browser remembers the last choice.

## Themes

There are 75 color themes, and each has a dark and a light mode. Seven are terminal
profiles. The rest are the palettes from [solo](https://github.com/corbtastik/solo).
You pick the theme and the mode on their own:

```bash
theme                  # list them all; * marks the current one
theme ls material      # list the ones that match
theme matrix-green     # switch (Tab completes)
mode light             # dark, light, auto or toggle
theme reset            # back to the default in settings.yml
```

The browser saves both choices and applies them before the page draws. The window
frame follows the mode, as it does on macOS.

## Image grids

The image grid comes from solo. It uses the same shortcode and the same `ig-*.yml`
files:

```njk
{% imageGrid %}                  {# src/_data/ig-images.yml, 4 columns #}
{% imageGrid "ig-camping", 2 %}  {# another file, 2 columns #}
```

```yaml
- name: "campfire"
  src: "https://storage.googleapis.com/corbs-foto/broken-bow-we-go/campfire.jpg"
  description: "Fire's going."
```

Click a photo to open it in place. The arrow buttons or the `←` and `→` keys move
through the set. A click or `Esc` closes it. With JavaScript off, each thumbnail
links to its photo.

Each gallery is also a folder under `~/images`. `ls -l` lists the captions, and
`cat`, `imgcat` or `open` prints a photo inline.

## Markdown and components

The [demo page](https://promptly-blog.web.app/demo/) shows all of these:

- Standard markdown, plus definition lists, footnotes, task lists and indented code
  blocks. Headings get ids, so `/demo/#tables` links to a section.
- Code blocks with a label bar and a `[copy]` button. Text after the language sets
  the label: ```` ```yaml Front matter ````.
- Sortable tables. Click a header to sort. Click again to reverse.
- Image classes from solo: `thumbnail`, `is-16` to `is-512`, `is-circle-*`, and
  4:3, 3:4, 16:9 and 9:16 boxes such as `is-256-by-144`.
- Video embeds. `{% video %}` reads `src/_data/videos.yml`. `{% video "talks" %}`
  reads another file.
- PDFs. `{% pdf "guide.pdf" %}` shows `src/static/files/guide.pdf` in the page.

## PDFs

promptly shows PDFs in the page with [PDF.js](https://mozilla.github.io/pdf.js/).
This works for PDFs in posts and for PDFs in `~/s3`.

- Put a PDF in `src/static/files/`. It's served at `/files/<name>.pdf`, and the
  shell lists it in `~/files`.
- In a post, `{% pdf "guide.pdf" %}` shows it in place.
- At the prompt, `cat ~/files/guide.pdf` or `open ~/files/guide.pdf` shows it.
- Scroll to turn the pages. `[−]` and `[+]` zoom, and `[download]` saves it.

PDF.js loads only the first time a PDF shows, so other pages stay light. Each page
draws as it scrolls into view. With JavaScript off, the viewer is a plain link.

## Videos

A folder of videos becomes a library, after
[playful](https://github.com/corbtastik/playful), in promptly's terminal style.

- Put videos in `src/static/videos/`. They're served at `/videos/<name>`, the
  shell lists them in `~/videos`, and `/videos/` is the library page.
- `play ~/videos` (or the `~/videos` tab) shows the library: thumbnails, length,
  progress, a muted preview on hover, a filter, five sorts, a card size slider
  and *continue watching*.
- `play clip.mp4` (or `cat` or `open`) shows the player. It has a seek bar with
  a frame preview on hover, speed, volume, picture-in-picture, fullscreen and
  download. It remembers where you stopped.
- Click the video to give it the keyboard: space, the arrows, Home/End and 0–9.
  Any other key goes back to the prompt.
- Titles and descriptions come from `src/_data/videoMeta.yml`, or from the file
  name.

The browser makes the thumbnails from the video itself, so there's no ffmpeg
step. Any `~/s3` folder with videos works the same way, and the S3 proxy passes
range requests through so seeking works. mp4, m4v, webm, mov and ogv play when
the browser can decode them.

## S3 browser extension

The S3 browser mounts an S3 API at `~/s3`, so you can browse buckets from the
shell. It works with AIstor, MinIO and AWS S3. It runs on the dev server only, and
it is off by default. Turn it on in `settings.yml`:

```yaml
extensions:
  s3: true
```

Then copy `.env.example` to `.env` and fill it in:

```bash
S3_ENDPOINT=https://s3.example.com   # the S3 API endpoint
S3_USERNAME=…                        # the user name (access key)
S3_PASSWORD=…                        # the password (secret key)
S3_REGION=us-east-1                  # optional
```

Then run `npm start` and try it:

```bash
s3                          # where ~/s3 points, and as whom
cd ~/s3 && ls -l            # the buckets this user can list
cd my-bucket/logs && ls -lt
cat report.json             # text prints; images show inline
cat slides.pdf              # PDFs open in the viewer
open archive.zip            # downloads the file
```

`cd`, `ls`, `cat`, `head`, `wc`, `tree`, `find` and Tab completion all work in
`~/s3`. Folders load the first time a command touches them. A listing stops at
1000 entries, and `cat` prints the first 256K of a text file.

How it keeps the credentials safe:

- The password never reaches the browser. The dev server runs a small proxy,
  `extensions/s3/middleware.ts`, that signs each request as the `.env` user.
- The S3 server's own policies decide what you see. A user who can't list a
  bucket gets `Permission denied`.
- The proxy is read-only. It only lists and reads.
- The proxy only answers requests from your own machine.
- `npm run build` and `npm run deploy` never load it, and `.env` is in
  `.gitignore`. The deployed site has no `~/s3`.

`npm run typecheck` checks the extension's TypeScript.

## Deploying

The site deploys to Firebase Hosting. `firebase.json` names the site
(`promptly-blog`) and builds before each deploy:

```bash
firebase login   # once
npm run deploy
```

To use your own site, change `site` in `firebase.json` and the project in
`.firebaserc`. Then set `url` in `settings.yml` to match.

## License

MIT. See [LICENSE](LICENSE).
