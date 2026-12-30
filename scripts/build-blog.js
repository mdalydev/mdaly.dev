const fs = require("fs");
const path = require("path");
const { marked } = require("marked");

const SITE_URL = "https://mdaly.dev";
const SITE_NAME = "Markham Daly";

const POSTS_DIR = path.join("content", "posts");
const BLOG_DIR = "blog";
const POST_TEMPLATE_PATH = path.join("templates", "post.html");
const BLOG_INDEX_TEMPLATE_PATH = path.join("templates", "blog-index.html");

// Posts per page on the blog index
const POSTS_PER_PAGE = 5;

// Optional in-post pagination. Put <!-- pagebreak --> on its own line in a post
// to split it across /blog/<slug>/ and /blog/<slug>/2/ etc. No post uses it yet.
const PAGEBREAK = "<!-- pagebreak -->";

function parseFrontmatter(raw) {
  const m = raw.match(/^---\s*([\s\S]*?)\s*---\s*([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };

  const fm = m[1].trim();
  const body = m[2].trim();

  const meta = {};
  for (const line of fm.split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return { meta, body };
}

function slugFromFilename(filename) {
  return filename
    .replace(/^\d{4}-\d{2}-\d{2}-/, "")
    .replace(/\.md$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isoDate(date) {
  return String(date || "").replace(/\//g, "-");
}

function rfc822(date) {
  const [y, m, d] = String(date || "").split("/").map(Number);
  if (!y || !m || !d) return new Date().toUTCString();
  return new Date(Date.UTC(y, m - 1, d)).toUTCString();
}

/**
 * Image sizing support from markdown alt text.
 *
 * Normal:
 * ![My image](/blog/images/example.png)
 *
 * Wide:
 * ![My image|wide](/blog/images/example.png)
 *
 * Full:
 * ![My image|full](/blog/images/example.png)
 */
function enhanceImages(html) {
  return html.replace(/<img([^>]*?)alt="([^"]*?)"([^>]*?)>/gi, (match, pre, alt, post) => {
    let cleanAlt = alt.trim();
    let className = "blog-image";

    if (cleanAlt.endsWith("|wide")) {
      cleanAlt = cleanAlt.replace(/\|wide$/, "").trim();
      className += " blog-image--wide";
    } else if (cleanAlt.endsWith("|full")) {
      cleanAlt = cleanAlt.replace(/\|full$/, "").trim();
      className += " blog-image--full";
    }

    return `<img${pre}alt="${escapeHtml(cleanAlt)}"${post} class="${className}" loading="lazy">`;
  });
}

function renderPage(body) {
  return enhanceImages(marked.parse(body));
}

function pageUrl(slug, n) {
  return n === 1 ? `/blog/${slug}/` : `/blog/${slug}/${n}/`;
}

function indexUrl(n) {
  return n === 1 ? "/blog/" : `/blog/${n}/`;
}

function buildPostNav(slug, n, total) {
  if (total === 1) {
    return `<nav class="pagenav"><a class="term" href="/blog/">cd /home/mdaly/blog</a></nav>`;
  }

  const parts = [];
  parts.push(n > 1 ? `<a class="term" href="${pageUrl(slug, n - 1)}">cd ..</a>` : `<span></span>`);
  parts.push(`<span class="pagecount">Part ${n} of ${total}</span>`);
  parts.push(n < total ? `<a class="term" href="${pageUrl(slug, n + 1)}">cd /home/mdaly/page${n + 1}</a>` : `<a class="term" href="/blog/">cd /home/mdaly/blog</a>`);

  return `<nav class="pagenav">\n  ${parts.join("\n  ")}\n</nav>`;
}

function buildIndexNav(n, total) {
  if (total === 1) return "";

  const parts = [];
  parts.push(n > 1 ? `<a class="term" href="${indexUrl(n - 1)}">cd ..</a>` : `<span></span>`);
  parts.push(`<span class="pagecount">Page ${n} of ${total}</span>`);
  parts.push(n < total ? `<a class="term" href="${indexUrl(n + 1)}">cd /home/mdaly/page${n + 1}</a>` : `<a class="term" href="/">cd /home/mdaly</a>`);

  return `<nav class="pagenav">\n  ${parts.join("\n  ")}\n</nav>`;
}

function buildFeed(posts) {
  const items = posts
    .map(p => {
      return [
        "    <item>",
        `      <title>${escapeHtml(p.title)}</title>`,
        `      <link>${SITE_URL}/blog/${p.slug}/</link>`,
        `      <guid>${SITE_URL}/blog/${p.slug}/</guid>`,
        `      <pubDate>${rfc822(p.date)}</pubDate>`,
        `      <description>${escapeHtml(p.description)}</description>`,
        "    </item>"
      ].join("\n");
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeHtml(SITE_NAME)}</title>
    <link>${SITE_URL}/blog/</link>
    <description>Notes from the home lab and from working in email security.</description>
    <language>en</language>
${items}
  </channel>
</rss>
`;
}

function buildSitemap(posts, indexPages) {
  const urls = [
    { loc: `${SITE_URL}/`, lastmod: "" },
    { loc: `${SITE_URL}/blog/`, lastmod: posts[0] ? posts[0].date : "" }
  ];

  for (let n = 2; n <= indexPages; n++) {
    urls.push({ loc: `${SITE_URL}${indexUrl(n)}`, lastmod: posts[0] ? posts[0].date : "" });
  }

  for (const p of posts) {
    const pages = p.pages || 1;
    for (let n = 1; n <= pages; n++) {
      urls.push({ loc: `${SITE_URL}${pageUrl(p.slug, n)}`, lastmod: p.date });
    }
  }

  const body = urls
    .map(u =>
      u.lastmod
        ? `  <url><loc>${u.loc}</loc><lastmod>${isoDate(u.lastmod)}</lastmod></url>`
        : `  <url><loc>${u.loc}</loc></url>`
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
}

function postListItem(p) {
  return `
<div class="post">
  <div><a href="/blog/${p.slug}/">${escapeHtml(p.title)}</a></div>
  <div class="meta">${escapeHtml(p.date || "")}${p.pages > 1 ? ` &middot; ${p.pages} parts` : ""}</div>
  ${p.description ? `<div class="desc">${escapeHtml(p.description)}</div>` : ""}
</div>`.trim();
}

function main() {
  console.log("== Blog build starting ==");

  ensureDir(BLOG_DIR);

  if (!fs.existsSync(POSTS_DIR)) {
    console.log(`No posts directory found at: ${POSTS_DIR}`);
    process.exit(0);
  }

  const postTemplate = fs.readFileSync(POST_TEMPLATE_PATH, "utf8");
  const blogIndexTemplate = fs.readFileSync(BLOG_INDEX_TEMPLATE_PATH, "utf8");

  const files = fs.readdirSync(POSTS_DIR).filter(f => f.toLowerCase().endsWith(".md"));
  console.log(`Found ${files.length} markdown post(s) in ${POSTS_DIR}`);

  const posts = [];

  for (const file of files) {
    const raw = fs.readFileSync(path.join(POSTS_DIR, file), "utf8");
    const { meta, body } = parseFrontmatter(raw);

    const title = meta.title || "Untitled";
    const date = meta.date || "";
    const description = meta.description || "";
    const slug = slugFromFilename(file);

    const chunks = body.split(PAGEBREAK).map(c => c.trim()).filter(Boolean);
    const total = chunks.length;

    for (let i = 0; i < total; i++) {
      const n = i + 1;
      const contentHtml = renderPage(chunks[i]);

      let outDir = path.join(BLOG_DIR, slug);
      if (n > 1) outDir = path.join(outDir, String(n));
      ensureDir(outDir);

      const pageTitle = total > 1 ? `${title} (Part ${n} of ${total})` : title;

      const html = postTemplate
        .split("{{TITLE}}").join(escapeHtml(title))
        .split("{{PAGE_TITLE}}").join(escapeHtml(pageTitle))
        .split("{{DATE}}").join(escapeHtml(date))
        .split("{{DESCRIPTION}}").join(escapeHtml(description))
        .split("{{PARTLABEL}}").join(total > 1 ? `Part ${n} of ${total}` : "")
        .split("{{PAGENAV}}").join(buildPostNav(slug, n, total))
        .replace("{{CONTENT}}", contentHtml);

      fs.writeFileSync(path.join(outDir, "index.html"), html);
      console.log(`Built: ${pageUrl(slug, n)}`);
    }

    posts.push({ title, date, slug, pages: total, description });
  }

  posts.sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  // ---- blog index, paginated ------------------------------------------------
  const indexPages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE));

  for (let n = 1; n <= indexPages; n++) {
    const slice = posts.slice((n - 1) * POSTS_PER_PAGE, n * POSTS_PER_PAGE);

    const postsHtml =
      slice.length === 0
        ? `<div class="post"><div style="color: rgba(243,234,219,0.78);">No posts yet.</div></div>`
        : slice.map(postListItem).join("\n");

    const indexHtml = blogIndexTemplate
      .split("{{POSTS}}").join(postsHtml)
      .split("{{INDEX_NAV}}").join(buildIndexNav(n, indexPages))
      .split("{{INDEX_TITLE}}").join(n === 1 ? "Blog" : `Blog (Page ${n})`)
      .split("{{INDEX_LABEL}}").join(n === 1 ? "" : `Page ${n} of ${indexPages}`);

    let outDir = BLOG_DIR;
    if (n > 1) outDir = path.join(BLOG_DIR, String(n));
    ensureDir(outDir);

    fs.writeFileSync(path.join(outDir, "index.html"), indexHtml);
    console.log(`Built: ${indexUrl(n)} (index, page ${n} of ${indexPages})`);
  }

  fs.writeFileSync("feed.xml", buildFeed(posts));
  console.log("Built: /feed.xml");

  fs.writeFileSync("sitemap.xml", buildSitemap(posts, indexPages));
  console.log("Built: /sitemap.xml");

  console.log("== Blog build complete ==");
}

main();
