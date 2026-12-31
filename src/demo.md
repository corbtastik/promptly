---
title: The promptly demo
description: Every feature of promptly on one page.
fsPath: "~/demo.md"
layout: layouts/file.njk
permalink: /demo/
date: 2026-12-29
---

promptly is an [Eleventy](https://www.11ty.dev/) theme for blogs. It looks like a
terminal on a Mac, and it works like one. Every page is plain HTML. The prompt at the
bottom of each page is live. Type a command, or click a name and the shell types it
for you.

This page shows every feature in one place. It follows the
[Solo demo page](https://solo-11ty.web.app/), section by section.

Type `theme` at the prompt to change colors as you read.

## promptly is useful if...

* You write in markdown and want a blog that feels like your terminal.
* You want pages that work with JavaScript on or off.
* You want readers to explore with `ls`, `cd`, `cat` and `grep`.
* You want a lot of color themes, each in light and dark.

This page comes from one markdown file, `src/demo.md`. In the shell it lives at
`~/demo.md`. Run `head -n 20 ~/demo.md` to read its first lines.

## What you get

* **A terminal window** with traffic lights, tabs and a colored prompt.
  The default theme draws it in magenta, yellow and cyan on navy.
* **A live shell.** It has 24 commands, tab completion, history and aliases. Run
  `help` to see them.
* **A filesystem built from your content.** Posts live in `~/posts`, tags in
  `~/tags` and photos in `~/images`.
* **Real URLs.** When you `cat` a post, the address bar moves to that post.
* **75 color themes**, each with a light and a dark mode.
* **Code block headers** with a label and a copy button.
* **Sortable tables.** Click a column header to sort it.
* **Image classes** for squares, circles and four aspect ratios.
* **More markdown:** definition lists, footnotes, task lists and indented code.
* **An image grid.** Click a photo to open it in place.
* **Video embeds** from a data file.
* **An Atom feed** at `~/feed.xml`.

## Usage

You need [Node.js](https://nodejs.org/). Clone the repository, then:

```bash Get promptly
npm install
npm start
```

Eleventy serves the site at `http://localhost:8080`. It rebuilds each time you save.
`npm run build` writes the site to `_site`.

**You write posts in `src/posts/`.** Each markdown file there becomes a post. It also
shows up as a file in `~/posts`.

### Other files

* Edit `settings.yml` to set the title, the prompt, the banner and the tabs.
* Edit `src/about.md` for the about page.
* Edit `src/_data/terminalThemes.json` or `src/_data/palettes.json` to add colors.
* Add photo sets as `src/_data/ig-*.yml`, and videos to `src/_data/videos.yml`.
* Drop static files, like images or `robots.txt`, into `src/static/`.
* Edit `README.md` before you push your code.

### Skip `<h1>` tags

Each page prints its title as the `<h1>`. Start your own headings at level 2.

## Color themes

You change colors by typing. Two commands each do one job:

```bash
theme                 # list all 75 themes
theme ls matrix       # list the ones that match
theme matrix-green    # switch themes
mode toggle           # flip between dark and light
mode auto             # follow your operating system
theme reset           # go back to the default
```

* `theme` picks the colors. Tab completes the names.
* `mode` picks light or dark. `dark` and `light` work alone too.
* The yellow light in the title bar flips dark and light with one click.

Every theme has a light and a dark version, so the two commands combine. Pick Matrix
Green, switch to light, and you get Matrix Green's light version. The browser saves
both choices. A small script applies them before the page draws, so the colors never
flash.

Seven themes were made for the terminal. The other 68 come from
[solo](https://github.com/corbtastik/solo). Each of those has twelve colors per mode:

```json
{
  "id": "matrix-green",
  "name": "Matrix Green",
  "light": {
    "bg": "#f0fff4", "text": "#003300", "heading": "#001a00",
    "link": "#008000", "primary": "#008000", "surface": "#ffffff",
    "border": "#b3ffc1", "shKeyword": "#008000", "shString": "#008000",
    "shFunction": "#006600", "shVariable": "#00ff41", "shComment": "#a1a1a1"
  },
  "dark": { "...": "..." }
}
```

`src/_data/themes.js` maps those twelve colors onto the terminal. The primary color
goes to the prompt and the headings. The link color goes to paths and links. The
syntax colors go to code and to `ls`. Add an entry to `palettes.json` and it shows
up in `theme`. Delete one and it's gone.

To change the default, set `theme` and `mode` in `settings.yml`. `mode` takes `dark`,
`light` or `auto`.

## Markdown elements

Everything below is plain markdown. Switch themes as you scroll to see each element
in each set of colors.

### Headings

The page title owns `<h1>`, so headings start at level 2. The shell shows their `#`
marks, the way a terminal markdown viewer does.

#### Heading level 4

##### Heading level 5

###### Heading level 6

### Text

A plain paragraph, with *emphasis*, **strong emphasis**, ***both at once***,
~~strikethrough~~, `inline code`, and a [link](https://www.11ty.dev/).

Smart typography is on. "Double quotes" and 'single quotes' curl. Two hyphens -- make
an en dash, and three --- make an em dash. Three dots... turn into one character.

Two spaces at the end of a line  
start a new line in the same paragraph.

A backslash escapes markdown, so \*this\* keeps its asterisks.

### Lists

Unordered, nested three deep:

* A first item
* A second item
  * A nested item
  * Another nested item
    * A third level
* A third item

Ordered, with a nested ordered list:

1. First
2. Second
   1. Second, first
   2. Second, second
3. Third

A list can start at any number:

7. Seven
8. Eight

Task lists work too:

* [x] Port the Solo demo to promptly
* [x] Add color themes
* [ ] Write the next post

A loose list has blank lines between its items. Markdown wraps each item in a
paragraph, so the items spread out:

* The first item, in its own paragraph.

* The second item, the same way.

### Definition lists

Definition lists come from kramdown. promptly supports them too:

Term
: The definition sits under the term.

A second term
: Its first definition.
: A second definition for the same term.

### Blockquotes

> A blockquote takes the muted text color and a bar down the left side.
>
> It can hold more than one paragraph.

> Blockquotes nest:
>
> > The inner one gets its own bar.

### Code

Inline `code` sits on a raised background. Every fenced block gets a header bar. The
label names the language. Click `[copy]` to copy the block.

Prism highlights the code at build time, so the browser does no work. The label comes
from the language:

```typescript
type Theme = { id: string; light: Colors; dark: Colors };

// Pick the colors for the current mode.
export function colors(theme: Theme, mode: "light" | "dark"): Colors {
  return mode === "dark" ? theme.dark : theme.light;
}
```

```go
func greet(name string) string {
	return fmt.Sprintf("Hello, %s", name)
}
```

```css
.screen {
  padding: 8px 14px 30px;
  background: var(--bg);
}
```

Anything after the language becomes a custom label. So ```` ```yaml Front matter ````
gives you this:

```yaml Front matter
title: Hello, world
date: 2026-12-29
tags: [meta]
```

A fence with no language gets the same frame and a plain `text` label:

```
$ npm run build
[11ty] Wrote 19 files in 0.13 seconds
```

An indented block, four spaces in, works the same way:

    git clone https://github.com/corbtastik/promptly
    npm install

### Tables

The header row uses the theme's accent color, in reverse video, like a terminal app.
**Click a column header to sort. Click it again to reverse.**

| Player | BA | HR |
|--------|----|----|
| Hank Aaron | .305 | 755 |
| Babe Ruth | .342 | 714 |
| Mookie Wilson | .274 | 67 |

Numeric columns sort by value. Sort by HR and 67 comes before 714.

Columns take their alignment from the separator row:

| Left | Centered | Right |
|:-----|:--------:|------:|
| Hank Aaron | Right fielder | .305 |
| Babe Ruth | Outfielder | .342 |
| Mookie Wilson | Center fielder | .274 |

And a plain reference table:

| Element | Variable | Shows up in |
|---------|----------|-------------|
| Body text | `--fg` | Paragraphs, lists |
| Links | `--cyan` | Links and paths |
| Headings | `--magenta` | Headings and the prompt |
| Rules | `--border` | Tables, code frames and the file header |
| Code | `--raised` | `<pre>` and `<code>` |

### Links and images

An [inline link](https://www.11ty.dev/), a
[link with a title](https://www.11ty.dev/ "The Eleventy site"), a bare autolink
<https://www.11ty.dev/>, and a [reference link][11ty] defined below.

[11ty]: https://www.11ty.dev/

Images shrink to fit the window:

![An example image](/example.svg)

### Footnotes

Footnotes are another kramdown feature.[^note] They collect at the bottom of the
page, under a rule.[^second]

[^note]: The note itself. It can hold `code` and [links](https://www.11ty.dev/).
[^second]: A second note, to show how they stack.

### Horizontal rules

Three or more hyphens, asterisks or underscores make a rule:

---

### Inline HTML

Raw HTML passes through. So <kbd>Ctrl</kbd> + <kbd>L</kbd>, <mark>marked text</mark>,
H<sub>2</sub>O, 2<sup>10</sup>, and <abbr title="Cascading Style Sheets">CSS</abbr>
all work.

## Markdown images

Plain markdown images get the default style. They shrink to fit the window, so a
photo of any size fits:

```markdown Markdown
![BIG yawn Bucky](big-tongue-bucky.jpg "Sleepy Bucky")
```

![BIG yawn Bucky](https://storage.googleapis.com/corbs-foto/broken-bow-we-go/big-tongue-bucky.jpg "Sleepy Bucky")

## Styled images

For a set size, use the size and ratio classes. They are the same ones
[yolo-11ty](https://yolo-11ty.web.app/#styled-images) uses. Markdown's `![]()` has
no place for a class, so write an `<img>` tag:

```html HTML
<img class="is-256" src="bluebonnet.jpg" alt="Bluebonnet">
```

Each class sets a width and an aspect ratio. `object-fit: cover` crops the photo to
fill the box, so nothing gets squashed.

### Thumbnail

128px square. Use the `thumbnail` class.

<img class="thumbnail" src="https://storage.googleapis.com/corbs-foto/broken-bow-we-go/big-tongue-bucky.jpg" alt="Bucky" loading="lazy">

### Square

Classes: `is-16` through `is-512`.

<img class="is-256" src="https://storage.googleapis.com/corbs-foto/bigd/granada-theater-greenville-1150.jpg" alt="The Granada Theater" loading="lazy">

### Circle

Classes: `is-circle-16` through `is-circle-512`.

<img class="is-circle-256" src="https://storage.googleapis.com/corbs-foto/broken-bow-we-go/big-tongue-bucky.jpg" alt="Bucky" loading="lazy">

### 4:3 ratio

Classes: `is-100-by-75` through `is-640-by-480`.

<img class="is-256-by-192" src="https://storage.googleapis.com/corbs-foto/flowerhood/bluebonnet.jpg" alt="Bluebonnet" loading="lazy">

### 3:4 ratio

Classes: `is-75-by-100` through `is-480-by-640`.

<img class="is-240-by-320" src="https://storage.googleapis.com/corbs-foto/flowerhood/bluebonnet.jpg" alt="Bluebonnet" loading="lazy">

### 16:9 ratio

Classes: `is-112-by-63` through `is-640-by-360`.

<img class="is-256-by-144" src="https://storage.googleapis.com/corbs-foto/flowerhood/bluebonnet.jpg" alt="Bluebonnet" loading="lazy">

### 9:16 ratio

Classes: `is-63-by-112` through `is-360-by-640`.

<img class="is-225-by-400" src="https://storage.googleapis.com/corbs-foto/flowerhood/bluebonnet.jpg" alt="Bluebonnet" loading="lazy">

## Image grid

The grid shows photos inline. Click one to open it in place. The arrows, or the left
and right keys, step through the set. Click the photo or press Escape to go back. The
grid uses the same data format as solo and yolo-11ty, so their `ig-*.yml` files
work here too.

1. Add images to `src/_data/ig-images.yml`.
2. Use the `imageGrid` shortcode.

{% raw %}
```html Shortcode
{% imageGrid %}
```
{% endraw %}

{% imageGrid %}

### Custom file and column count

Any file in `src/_data/` that starts with `ig-` works. The second argument sets the
number of columns:

{% raw %}
```html Custom data
{% imageGrid "ig-camping", 2 %}
```
{% endraw %}

{% imageGrid "ig-camping", 2 %}

Each set is also a folder in the shell. Try `ls -l ~/images/ig-camping`, then
`cat ~/images/ig-camping/campfire.jpg`.

## Videos

Embedded video, after [yolo-11ty](https://yolo-11ty.web.app/#videos). Add entries to
`src/_data/videos.yml`, then call the shortcode:

{% raw %}
```html Shortcode
{% video %}
```
{% endraw %}

{% video %}

Each entry has a `name`, a `src` and a `description`. The `src` is an embed URL. For
YouTube that is `https://youtube.com/embed/<id>`. Pass another data file as an
argument, the same way the image grid does: {% raw %}`{% video "talks" %}`{% endraw %}.

## PDFs

A PDF opens right in the page. Put the file in `src/static/files/`, then call the
shortcode with its name:

{% raw %}
```html Shortcode
{% pdf "promptly-cheatsheet.pdf" %}
```
{% endraw %}

{% pdf "promptly-cheatsheet.pdf" %}

Scroll to turn the pages. `[−]` and `[+]` zoom, and `[download]` saves the file.
Each page draws as it scrolls into view, so a long PDF opens fast.

Every PDF in `src/static/files/` is also a file in `~/files`. Run
`cat ~/files/promptly-cheatsheet.pdf` to open it at the prompt. With JavaScript
off, the viewer is a plain link, and the browser opens the file itself.

## Video library

Put videos in `src/static/videos/` and they become a library at
[`~/videos`](/videos/). Run `play ~/videos`, or click the `~/videos` tab:

* **The library** shows each video as a card with a thumbnail, its length and how
  far you got. Hover a card and it plays, muted. Filter by title, sort by date,
  title, length, size or last watched, and drag `size` to resize the cards.
  Videos you started show up under *continue watching*.
* **The player** opens when you click a card, or run `play clip.mp4`. Drag the
  seek bar, or hover it to see that frame. It has speed, volume,
  picture-in-picture, fullscreen and download. It remembers where you stopped.

Click the video to give it the keyboard. Then space plays and pauses, the arrows
skip 5 seconds, and 0 to 9 jump through it. Type any letter and you're back at the
prompt.

The browser makes the thumbnails itself, so there's no build step. Titles come
from the file names, or from `src/_data/videoMeta.yml`:

```yaml src/_data/videoMeta.yml
mandelbrot-zoom.mp4:
  title: Mandelbrot zoom
  description: A slow dive into the Mandelbrot set. ffmpeg draws every frame.
```

The same library works for any folder of videos in `~/s3`. The four demo clips
come from ffmpeg's own test sources.

## Author

[corbtastik](https://github.com/corbtastik) built promptly.

<img class="avatar" src="https://github.com/corbtastik.png?size=400" alt="corbtastik" width="200" height="200">

## Credits

promptly stands on these projects:

| Project | What it gave |
|---------|--------------|
| [Solo](https://github.com/chibicode/solo) by [Shu Uesugi](https://github.com/chibicode) | The layout of this demo page |
| [solo](https://github.com/corbtastik/solo) | The palettes, image grid, image classes and video embeds |
| [yolo-11ty](https://yolo-11ty.web.app/) | Where those palettes and parts started |
| [Eleventy](https://www.11ty.dev/) | The site generator |
| [Prism](https://prismjs.com/) | Code highlighting |
| [figlet.js](https://github.com/patorjk/figlet.js) | The banner on the home page |
| [PDF.js](https://mozilla.github.io/pdf.js/) | The PDF viewer |
| [JetBrains Mono](https://www.jetbrains.com/lp/mono/) | The typeface |
| [markdown-it](https://github.com/markdown-it/markdown-it) | Markdown, plus the definition list, footnote and task list plugins |
| [bat](https://github.com/sharkdp/bat) | The idea for the file header on `cat` |

Solo, Eleventy, Prism, figlet.js and markdown-it use the MIT License.
JetBrains Mono uses the Open Font License. bat uses MIT and Apache 2.0. PDF.js uses
Apache 2.0.

### License

[MIT](https://opensource.org/license/mit), the same license Solo carries.
