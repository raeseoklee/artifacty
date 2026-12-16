import assert from "node:assert/strict";
import test from "node:test";
import { renderContent, safeMarkdownUrl } from "../src/lib/render.js";

const markdown = (source) => renderContent("markdown", source, {}, {});

test("safeMarkdownUrl rejects javascript: URLs hidden by characters the browser removes", () => {
  const hidden = [
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "java\rscript:alert(1)",
    "\u0000javascript:alert(1)",
    " \u0001\u001fjavascript:alert(1)",
    "javascript:alert(1)\u0000",
    "JaVaScRiPt:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd"
  ];
  for (const href of hidden) {
    assert.equal(safeMarkdownUrl(href), "", JSON.stringify(href));
    assert.equal(safeMarkdownUrl(href, { image: true }), "", JSON.stringify(href));
  }
});

test("safeMarkdownUrl keeps web, mail, in-page, and relative links", () => {
  for (const href of ["https://example.com/a?b#c", "http://example.com", "#section", "/artifacts/x", "./a.md", "../b.md", "?q=1", "notes.md", "//example.com/x"]) {
    assert.equal(safeMarkdownUrl(href), href);
  }
  assert.equal(safeMarkdownUrl("mailto:a@example.com"), "mailto:a@example.com");
  assert.equal(safeMarkdownUrl("mailto:a@example.com", { image: true }), "", "images load only from web or relative URLs");
  assert.equal(safeMarkdownUrl("data:image/png;base64,AAAA", { image: true }), "");
});

test("Markdown links and images whose URL hides a script scheme render as text", () => {
  const cases = [
    "[a](<java\tscript:alert(1)>)",
    "[a](<\u0001javascript:alert(1)>)",
    "[a]: <java\tscript:alert(1)>\n\n[a]",
    "![a](<java\tscript:alert(1)>)",
    "<javascript:alert(1)>"
  ];
  for (const source of cases) {
    const html = markdown(source);
    assert.doesNotMatch(html, /<a\s/, JSON.stringify(source));
    assert.doesNotMatch(html, /<img\s/, JSON.stringify(source));
    assert.doesNotMatch(html, /href="[^"]*script/i, JSON.stringify(source));
  }
});

test("Markdown still renders safe links", () => {
  const html = markdown("[ok](https://example.com) [rel](./a.md) [mail](mailto:a@example.com) [top](#top)");
  assert.match(html, /<a href="https:\/\/example\.com" rel="noopener noreferrer" target="_blank">ok<\/a>/);
  assert.match(html, /<a href="\.\/a\.md">rel<\/a>/);
  assert.match(html, /<a href="mailto:a@example\.com">mail<\/a>/);
  assert.match(html, /<a href="#top">top<\/a>/);
});
