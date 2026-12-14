import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { PAGES, SITE_URL } from "./site.js";
import { buildRobotsTxt, buildSitemap, readCanonical, renderPageHtml, seoPlugin } from "./plugin.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const gallery = PAGES.find((page) => page.path === "/gallery");

describe("SEO configuration", () => {
  it("uses the production www origin, which the apex domain redirects to", () => {
    expect(SITE_URL).toBe("https://www.bixihomes.com");
    expect(readCanonical(indexHtml)).toBe(`${SITE_URL}/`);
  });

  it("lists only real routes, never home-page section anchors", () => {
    for (const page of PAGES) {
      expect(page.path).toMatch(/^\/[a-z0-9-]*$/);
      expect(page.path).not.toContain("#");
    }
  });

  it("keeps structured data valid JSON with the expected types", () => {
    const json = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
    const graph = JSON.parse(json)["@graph"];
    expect(graph.map((node) => node["@type"])).toEqual(["Organization", "WebSite"]);
    expect(graph[0].url).toBe(`${SITE_URL}/`);
  });
});

describe("sitemap and robots", () => {
  it("builds a sitemap of absolute canonical URLs", () => {
    const xml = buildSitemap();
    expect(xml).toContain("<loc>https://www.bixihomes.com/</loc>");
    expect(xml).toContain("<loc>https://www.bixihomes.com/gallery</loc>");
    expect(xml.match(/<loc>/g)).toHaveLength(PAGES.length);
    expect(xml).not.toMatch(/#|priority|changefreq/);
  });

  it("points robots.txt at the sitemap and blocks nothing", () => {
    const robots = buildRobotsTxt();
    expect(robots).toContain("Sitemap: https://www.bixihomes.com/sitemap.xml");
    expect(robots).not.toMatch(/Disallow:\s*\//);
  });
});

describe("per-page HTML", () => {
  const html = renderPageHtml(indexHtml, gallery);

  it("gives the gallery its own canonical, URL, title and description", () => {
    expect(readCanonical(html)).toBe("https://www.bixihomes.com/gallery");
    expect(html).toContain('<meta property="og:url" content="https://www.bixihomes.com/gallery" />');
    expect(html).toContain("<title>Project Gallery | Bixi Homes</title>");
    expect(html.match(/Project Gallery \| Bixi Homes/g)).toHaveLength(4);
    expect(html.match(/Photos and videos from real Bixi Homes projects/g)).toHaveLength(3);
  });

  it("keeps exactly one canonical tag", () => {
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
  });

  it("escapes page text placed into attributes", () => {
    const out = renderPageHtml(indexHtml, { path: "/x", title: 'A "B" <C>', description: "D & E" });
    expect(out).toContain("<title>A &quot;B&quot; &lt;C&gt;</title>");
    expect(out).toContain('content="D &amp; E"');
  });

  it("fails loudly if a head tag it needs is missing", () => {
    expect(() => renderPageHtml("<html><head></head></html>", gallery)).toThrow(/not found/);
  });
});

describe("Search Console verification tag", () => {
  it("is added only when a token is configured", () => {
    expect(seoPlugin().transformIndexHtml()).toEqual([]);
    expect(seoPlugin({ siteVerification: "abcDEF123_-xyz" }).transformIndexHtml()).toEqual([
      { tag: "meta", attrs: { name: "google-site-verification", content: "abcDEF123_-xyz" }, injectTo: "head" },
    ]);
  });

  it("rejects a pasted full meta tag instead of only its content value", () => {
    expect(() => seoPlugin({ siteVerification: '<meta name="google-site-verification" content="x">' })).toThrow(
      /only the content value/
    );
  });
});
