import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = path.resolve(process.argv[2] || path.join(root, ".omx/pages/artifacty"));
const read = (file) => readFileSync(path.join(root, file), "utf8");
const pages = JSON.parse(read("site/pages.json"));
const repo = "https://github.com/raeseoklee/artifacty";
const base = "https://raeseoklee.github.io/artifacty/";
const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const url = (lang, slug) => base + (lang === "ko" ? "ko/" : "") + slug;
const languages = ["en", "ko"];
const links = [];
mkdirSync(out, { recursive: true });
copyFileSync(path.join(root, "site/style.css"), path.join(out, "style.css"));

for (const lang of languages) {
  const ko = lang === "ko";
  const other = ko ? "en" : "ko";
  for (const [slug, page] of Object.entries(pages)) {
    const { title, summary, alt, sections } = page[lang];
    const href = url(lang, slug);
    const image = base + page.image;
    const doc = "docs/" + (ko ? "ko/" : "") + page.doc + ".md";
    assert(existsSync(path.join(root, doc)), doc);
    assert.deepEqual(
      sections.map((row) => row[2]),
      page.en.sections.map((row) => row[2])
    );
    const graph = [
      {
        "@type": "WebPage",
        url: href,
        name: title,
        description: summary,
        inLanguage: lang,
        image,
        about: { "@id": base + "#app" }
      },
      {
        "@type": "SoftwareApplication",
        "@id": base + "#app",
        name: "Artifacty",
        url: base,
        description: pages[""][lang].summary,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Linux, macOS, Windows",
        license: repo + "/blob/main/LICENSE",
        sameAs: [repo, "https://www.npmjs.com/package/artifacty"]
      }
    ];
    if (!slug)
      graph.push({
        "@type": "FAQPage",
        mainEntity: sections.map(([name, text]) => ({
          "@type": "Question",
          name,
          acceptedAnswer: { "@type": "Answer", text }
        }))
      });
    const local = (target) => new URL(target).pathname;
    const html = `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · Artifacty</title>
<meta name="description" content="${escape(summary)}">
<link rel="canonical" href="${href}">
${[...languages, "x-default"].map((code) => `<link rel="alternate" hreflang="${code}" href="${url(code, slug)}">`).join("\n")}
<meta property="og:type" content="website"><meta property="og:url" content="${href}">
<meta property="og:title" content="${escape(title)} · Artifacty"><meta property="og:description" content="${escape(summary)}">
<meta property="og:image" content="${image}"><meta property="og:image:alt" content="${escape(alt)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="${local(base)}style.css">
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c")}</script>
</head><body>
<header><a class="brand" href="${local(url(lang, ""))}">Artifacty</a>
<nav>${Object.entries(pages)
      .map(
        ([key, p]) =>
          `<a href="${local(url(lang, key))}"${key === slug ? ' aria-current="page"' : ""}>${escape(p[lang].nav)}</a>`
      )
      .join("")}</nav>
<a lang="${other}" href="${local(url(other, slug))}">${ko ? "English" : "한국어"}</a></header>
<main><article><div><h1>${escape(title)}</h1><p>${escape(summary)}</p>
<a class="action" href="${slug ? repo + "/blob/main/" + doc : local(url(lang, "setup/"))}">${slug ? (ko ? "관련 문서" : "Read the guide") : ko ? "설치 방법" : "Get started"} →</a>
<a href="${repo}">GitHub</a></div>
<a href="${local(image)}"><img src="${local(image)}" alt="${escape(alt)}"></a></article>
${sections.map(([heading, body, code]) => `<section><h2>${escape(heading)}</h2><div><p>${escape(body)}</p>${code ? `<pre><code>${escape(code)}</code></pre>` : ""}</div></section>`).join("\n")}
</main>
<footer><span>Artifacty · MIT</span><a href="${repo}/blob/main/${ko ? "SECURITY.ko.md" : "SECURITY.md"}">${ko ? "보안" : "Security"}</a><a href="${local(base)}llms.txt">llms.txt</a><a href="https://www.npmjs.com/package/artifacty">npm</a></footer>
</body></html>`;
    const dir = path.join(out, href.slice(base.length));
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "index.html"), html);
    copyFileSync(path.join(root, "docs/assets/screenshots", page.image), path.join(out, page.image));
    links.push(`- [${title}](${href})`);
  }
}
const index = read("llms.txt");
for (const [, file] of index.matchAll(
  /https:\/\/raw\.githubusercontent\.com\/raeseoklee\/artifacty\/main\/([^)]+)/g
)) {
  assert(existsSync(path.join(root, file)), file);
}
writeFileSync(path.join(out, "llms.txt"), index + "\n## Project website\n\n" + links.join("\n") + "\n");
const urls = languages.flatMap((lang) => Object.keys(pages).map((slug) => url(lang, slug)));
writeFileSync(
  path.join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((href) => `<url><loc>${href}</loc></url>`).join("\n")}
</urlset>\n`
);
console.log(`Built ${urls.length} pages in ${out}`);
