import highlight from "@comark/nuxt/plugins/highlight";
import toc from "@comark/nuxt/plugins/toc";

const highlightPlugin = highlight({
  themes: { light: "monokai", dark: "monokai" },
});

export const articlePlugins = [highlightPlugin, toc({ depth: 3 })];
