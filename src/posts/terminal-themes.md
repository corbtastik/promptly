---
title: Terminal themes
description: 75 color themes, each with a dark and a light mode.
date: 2026-12-18
tags: [guide, design]
---

There are 75 color themes, and every one has a dark and a light mode. You pick them
on two separate axes:

```bash
theme                  # list them all; * marks the current one
theme ls matrix        # only the ones that match
theme material-pink    # switch theme (Tab completes names)
mode light             # switch mode: dark, light, or auto
mode toggle            # flip between dark and light
theme reset            # back to the site's default
```

`dark` and `light` work on their own as shortcuts, and so do `theme dark` and
`theme light`. `auto` follows your operating system and changes when it does. Both
choices are saved in the browser and applied before the first paint, so pages never
flash the wrong colors.

The window chrome follows the mode, the way macOS does: a dark title bar and tabs in
dark mode, light ones in light mode.

## Where they come from

- **Terminal Themes**: seven profiles written for this blog. The default,
  **pygmalion**, is navy with magenta and cyan.
- **Solo**, **Material**, **Matrix**, **Chroma**, **Corbs** and **Original Yolo**:
  the palettes from [solo](https://github.com/corbtastik/solo), copied in unchanged.

## Adding one

Terminal profiles live in `src/_data/terminalThemes.json`. Each one sets the
terminal's colors for both modes:

```json
{
  "id": "midnight", "name": "Midnight", "description": "Ink blue, soft white",
  "dark":  { "bg": "#0b1020", "fg": "#e6e9f5", "muted": "#7d86a8", "bright": "#ffffff",
             "red": "#ff7a90", "green": "#7ee0a1", "yellow": "#f5d76e", "blue": "#82aaff",
             "magenta": "#c792ea", "cyan": "#89ddff", "cursor": "#c792ea",
             "selection": "rgba(199, 146, 234, 0.3)", "raised": "#141a30" },
  "light": { "bg": "#f4f6fc", "fg": "#1b2240", "...": "the same keys" }
}
```

You can also paste a palette in solo's format into `src/_data/palettes.json`.
`src/_data/themes.js` maps solo's `primary`, `link`, `heading`, `surface` and syntax
colors onto the prompt, `ls`, markdown and code.

Rebuild, and `theme midnight` works. To change the default for everyone, set `theme`
and `mode` in `settings.yml`.
