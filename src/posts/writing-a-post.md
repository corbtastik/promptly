---
title: Writing a post
description: Front matter, markdown, and where the files live.
date: 2026-12-22
tags: [eleventy, guide]
---

A post is a markdown file in `src/posts/`. Its file name becomes its name in the
shell, so `src/posts/writing-a-post.md` shows up as `~/posts/writing-a-post.md`
and is served at `/posts/writing-a-post/`.

## Front matter

```yaml
---
title: Writing a post
description: Shown in the feed and in search results.
date: 2026-12-22
tags: [eleventy, guide]
---
```

Each tag becomes a directory under `~/tags`, full of symlinks back to the posts.
Try `ls -l ~/tags/guide`.

## What markdown can do here

Headings show their `#` marks, the way a terminal markdown viewer would. **Bold**,
*italic*, `inline code` and [links](https://www.11ty.dev/) all work.

1. Numbered lists
2. keep their numbers
   - and nest

> Block quotes get a bar down the left side.

Code is highlighted at build time with Prism, so the browser does no work:

```ts
type Post = { title: string; date: Date; tags: string[] };

export const newest = (posts: Post[]) =>
  [...posts].sort((a, b) => b.date.getTime() - a.date.getTime());
```

Images scale to fit the window:

![A small terminal window icon](/favicon.svg)

## Pages that aren't posts

Put a markdown file anywhere in `src/` and give it an `fsPath`. That is how
`about.md` sits in the home directory:

```yaml
---
title: About
fsPath: "~/about.md"
layout: layouts/file.njk
permalink: /about/
---
```
