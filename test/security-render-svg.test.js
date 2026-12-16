import assert from "node:assert/strict";
import test from "node:test";
import { renderContent, sanitizeSvg } from "../src/lib/render.js";

function srcdocOf(html) {
  const match = /<iframe class="artifact-frame artifact-svg-frame[^"]*" sandbox srcdoc="([^"]*)"/.exec(html);
  assert.ok(match, "SVG renders in a sandboxed srcdoc frame");
  return match[1].replaceAll("&quot;", "\"").replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

test("SVG frames keep scripts disabled by sandbox and a script-src 'none' policy", () => {
  const html = renderContent("svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"><text>ok</text></svg>", {}, {});
  assert.doesNotMatch(html, /allow-scripts/);
  const frame = srcdocOf(html);
  assert.match(frame, /<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">/);
  assert.ok(frame.indexOf("Content-Security-Policy") < frame.indexOf("<svg"), "the policy precedes the content");
});

test("sanitizeSvg neutralizes script tags, event handlers, and javascript: hrefs", () => {
  const cleaned = sanitizeSvg([
    "<svg onload=\"alert(1)\"/ONCLICK='x' x=\"1\"onmouseover=y>",
    "<script>alert(1)</script><SCRIPT src=x></SCRIPT>",
    "<scr<script>ipt>alert(1)</scr</script>ipt>",
    "<a href=\"javascript:alert(1)\"><a xlink:href='JavaScript:alert(1)'><a href=javascript:alert(1)>",
    "<text>ok</text></svg>"
  ].join(""));
  assert.doesNotMatch(cleaned, /<\/?script/i);
  assert.doesNotMatch(cleaned, /[\s/"']on[a-z]+\s*=/i);
  assert.doesNotMatch(cleaned, /javascript:/i);
  assert.match(cleaned, /<text>ok<\/text>/);
});

test("sanitizeSvg runs in linear time on adversarial input", () => {
  const inputs = [
    "<script".repeat(40000),
    " onx".repeat(40000) + " ".repeat(40000),
    "href=".repeat(40000) + " ".repeat(40000),
    " on" + "a".repeat(200000),
    "<svg " + " on".repeat(60000)
  ];
  for (const input of inputs) {
    const started = process.hrtime.bigint();
    sanitizeSvg(input);
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(elapsedMs < 500, `sanitizeSvg took ${elapsedMs}ms on ${input.slice(0, 12)}...`);
  }
});

test("rendering a large hostile SVG stays fast", () => {
  const started = process.hrtime.bigint();
  renderContent("svg", `<svg>${"<script ".repeat(50000)}</svg>`, {}, {});
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(elapsedMs < 1000, `render took ${elapsedMs}ms`);
});
