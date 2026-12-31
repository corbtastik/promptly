---
title: A tour of the shell
description: Every command this blog understands, and the keys that drive it.
date: 2026-12-27
tags: [meta, guide]
---

The shell here is small, but it tries to behave like the shell on a Mac. This is the full list.

## Moving around

| Command | What it does |
| --- | --- |
| `ls [-l] [-a] [-t] [path]` | list a directory |
| `cd [path]` | change directory; `cd -` goes back, `cd` goes home |
| `pwd` | print the working directory |
| `tree [path]` | draw the filesystem |
| `open <path>` | show an image or PDF inline; for a page, load it for real, outside the session |

## Reading

| Command | What it does |
| --- | --- |
| `cat <file>` | print a post or page, or show an image or PDF (`less` and `more` do the same) |
| `head [-n N] <file>` | the first N lines of the raw markdown |
| `wc <file>` | lines, words and bytes |
| `grep [-i] <pattern> [path]` | search posts; it always recurses |
| `find <words>` | search names, titles, tags and contents; `search` works too |
| `find [path] [-name glob]` | the classic find: list files by name |
| `posts` | a table of every post: title, summary and date |
| `split`, `unsplit` | split the window into two shells, top and bottom; drag the divider to resize |
| `play [folder \| video]` | browse a folder of videos, or play one |
| `tags [tag]` | a table of every tag and the posts and pages that carry it |
| `settings` | a table of the site settings: name, value and what each is for |

## The rest

`help`, `man <cmd>`, `history`, `clear`, `echo`, `uptime`, `alias`, `neofetch`, `theme [name]` and `mode [dark|light|auto|toggle]`.
You can chain commands with `&&` and `;`.

## Keys

- `↑` / `↓` walk history. It's kept between visits.
- `Tab` completes. Press it twice to see every match.
- `Ctrl+L` clears, `Ctrl+C` cancels, `Ctrl+A` / `Ctrl+E` jump to the start or end,
  and `Ctrl+U` deletes to the start of the line.

## The window

The traffic lights work. Red opens a new session and takes you home. Yellow flips
between dark and light. Green zooms the window to fill the browser. The tabs
along the top are shortcuts for people who would rather click.
