/* Every post lives at ~/posts/<slug>.md in the virtual filesystem. */
export default {
  tags: ["posts"],
  layout: "layouts/file.njk",
  permalink: "/posts/{{ page.fileSlug }}/",
  eleventyComputed: {
    fsPath: (data) => `~/posts/${data.page.fileSlug}.md`,
  },
};
