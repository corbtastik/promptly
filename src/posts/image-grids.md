---
title: Image grids
description: Photo galleries from a YAML file, with a viewer that opens in place.
date: 2026-12-28
tags: [guide, design]
---

Image grids come from [solo](https://github.com/corbtastik/solo), with the same
shortcode and the same data files. Click a photo to open it. Then use the arrows
(or `←` and `→`) to move through the set, and click the photo or press `Esc` to go
back to the grid.

## Alpine and Marfa

1. Add images to `src/_data/ig-images.yml`.
2. Use the `imageGrid` shortcode.

{% raw %}
```njk Shortcode
{% imageGrid %}
```
{% endraw %}

{% imageGrid %}

## Custom file and column count

Pass the name of another data file and a column count. These four are from
`src/_data/ig-camping.yml`, in two columns:

{% raw %}
```njk Custom data
{% imageGrid "ig-camping", 2 %}
```
{% endraw %}

{% imageGrid "ig-camping", 2 %}

## The data

Each file is a list of images. `name` becomes the file name in the shell, and
`description` is the caption and alt text:

```yaml ig-camping.yml
- name: "campfire"
  src: "https://storage.googleapis.com/corbs-foto/broken-bow-we-go/campfire.jpg"
  description: "Fire's going."
```

## In the shell

Every gallery is also a directory under `~/images`, so the photos work like files:

```bash
ls -l ~/images/ig-camping       # captions in the last column
cat ~/images/ig-camping/campfire.jpg   # prints the photo inline (imgcat works too)
open ~/images/ig-images/rock-castle.jpg    # inline too; click it for full size
```

With JavaScript off, each thumbnail is a plain link to the full-size photo.
