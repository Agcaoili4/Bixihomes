import { PAGES, SITE_URL } from "./site.js";

const escapeAttr = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const escapeXml = (value) => escapeAttr(value).replace(/'/g, "&apos;");

export const pageUrl = (path, siteUrl = SITE_URL) => (path === "/" ? `${siteUrl}/` : `${siteUrl}${path}`);

const replaceOnce = (html, pattern, replacement, what) => {
  if (!pattern.test(html)) {
    throw new Error(`[seo] ${what} not found in index.html; keep that tag on one line.`);
  }
  return html.replace(pattern, replacement);
};

const setMeta = (html, attr, key, value) =>
  replaceOnce(
    html,
    new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`),
    `$1${escapeAttr(value)}$2`,
    `<meta ${attr}="${key}">`
  );

/** Canonical URL declared in an HTML document's <head>. */
export const readCanonical = (html) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];

/** Derives a page's HTML from the built index.html, swapping page-specific head tags. */
export function renderPageHtml(indexHtml, page, siteUrl = SITE_URL) {
  const url = pageUrl(page.path, siteUrl);
  let html = indexHtml;

  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${escapeAttr(page.title)}</title>`, "<title>");
  html = setMeta(html, "name", "title", page.title);
  html = setMeta(html, "property", "og:title", page.title);
  html = setMeta(html, "name", "twitter:title", page.title);

  html = setMeta(html, "name", "description", page.description);
  html = setMeta(html, "property", "og:description", page.description);
  html = setMeta(html, "name", "twitter:description", page.description);

  html = replaceOnce(
    html,
    /(<link rel="canonical" href=")[^"]*(")/,
    `$1${escapeAttr(url)}$2`,
    '<link rel="canonical">'
  );
  html = setMeta(html, "property", "og:url", url);

  return html;
}

export function buildSitemap(pages = PAGES, siteUrl = SITE_URL) {
  const urls = pages.map((page) => `  <url>\n    <loc>${escapeXml(pageUrl(page.path, siteUrl))}</loc>\n  </url>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

export function buildRobotsTxt(siteUrl = SITE_URL) {
  return ["User-agent: *", "Allow: /", "", `Sitemap: ${siteUrl}/sitemap.xml`, ""].join("\n");
}

const VERIFICATION_TOKEN = /^[A-Za-z0-9_-]{10,100}$/;

/** Vite plugin: per-page HTML, sitemap.xml, robots.txt, optional Search Console tag. */
export function seoPlugin({ siteVerification, pages = PAGES, siteUrl = SITE_URL } = {}) {
  const token = String(siteVerification ?? "").trim();
  if (token && !VERIFICATION_TOKEN.test(token)) {
    throw new Error("[seo] VITE_GOOGLE_SITE_VERIFICATION should be only the content value of Google's meta tag.");
  }

  return {
    name: "bixi-seo",
    enforce: "post",

    transformIndexHtml() {
      if (!token) return [];
      return [
        {
          tag: "meta",
          attrs: { name: "google-site-verification", content: token },
          injectTo: "head",
        },
      ];
    },

    generateBundle(_options, bundle) {
      const index = bundle["index.html"];
      if (!index || index.type !== "asset") {
        this.error("[seo] index.html was not found in the build output");
      }
      const indexHtml = String(index.source);

      const canonical = readCanonical(indexHtml);
      if (canonical !== pageUrl("/", siteUrl)) {
        this.error(`[seo] index.html canonical is "${canonical}" but SITE_URL is "${siteUrl}". Update one of them.`);
      }

      for (const page of pages) {
        if (page.path === "/") continue;
        this.emitFile({ type: "asset", fileName: page.file, source: renderPageHtml(indexHtml, page, siteUrl) });
      }

      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: buildSitemap(pages, siteUrl) });
      this.emitFile({ type: "asset", fileName: "robots.txt", source: buildRobotsTxt(siteUrl) });
    },
  };
}
