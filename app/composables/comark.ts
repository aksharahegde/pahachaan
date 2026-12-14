import shiki from "@comark/nuxt/plugins/shiki";
import toc from "@comark/nuxt/plugins/toc";
import light from "shiki/themes/github-light-default.mjs";
import dark from "shiki/themes/github-dark-default.mjs";
import python from "shiki/langs/python.mjs";
import css from "shiki/langs/css.mjs";
import html from "shiki/langs/html.mjs";
import kotlin from "shiki/langs/kotlin.mjs";
import go from "shiki/langs/go.mjs";
import rust from "shiki/langs/rust.mjs";
import sql from "shiki/langs/sql.mjs";
import swift from "shiki/langs/swift.mjs";
import dart from "shiki/langs/dart.mjs";
import toml from "shiki/langs/toml.mjs";
import ini from "shiki/langs/ini.mjs";
import xml from "shiki/langs/xml.mjs";
import markdown from "shiki/langs/markdown.mjs";
import http from "shiki/langs/http.mjs";
import jsonc from "shiki/langs/jsonc.mjs";

const languages = [
  python,
  css,
  html,
  kotlin,
  go,
  rust,
  sql,
  swift,
  dart,
  toml,
  ini,
  xml,
  markdown,
  http,
  jsonc,
];

// Shared Shiki instance for every Comark surface (blog articles, standalone
// pages, Uses). Themes are ThemeRegistration objects, not theme name strings.
export const shikiPlugin = shiki({
  themes: { light, dark },
  languages,
  // Keep light-mode token colors inline and expose dark colors only through
  // --shiki-dark; inline --shiki-dark on <pre> would leak dark values into light mode.
  preStyles: false,
});

export const articlePlugins = [shikiPlugin, toc({ depth: 3 })];
