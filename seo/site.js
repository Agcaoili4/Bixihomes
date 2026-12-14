// Single source of truth for crawlable pages. The build turns this into
// sitemap.xml, robots.txt and one HTML file per extra page (see ./plugin.js).
//
// Only real, separately addressable pages belong here. Home-page sections
// (#about, #services, #gallery, #contact) are not pages and must not be listed.

// Canonical origin: the apex bixihomes.com redirects here on Vercel.
// If the primary domain in Vercel ever changes, update this AND index.html.
export const SITE_URL = "https://www.bixihomes.com";

export const PAGES = [
  // Home: head tags come straight from index.html.
  { path: "/", file: "index.html" },
  {
    path: "/gallery",
    file: "gallery.html",
    title: "Project Gallery | Bixi Homes",
    description:
      "Photos and videos from real Bixi Homes projects: sloped and flat roofing, siding, fascia and gutters, and full builds.",
  },
];
