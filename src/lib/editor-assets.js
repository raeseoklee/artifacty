import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const APP_VERSION = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

export const EDITOR_CLIENT_PATH = "/assets/editor.js";
export const VIEWER_CLIENT_PATH = "/assets/viewer.js";
export const REACT_BUNDLE_PATH = "/assets/react-bundle.js";

export const EDITOR_VENDOR_PACKAGES = [
  "@codemirror/autocomplete",
  "@codemirror/commands",
  "@codemirror/lang-css",
  "@codemirror/lang-html",
  "@codemirror/lang-javascript",
  "@codemirror/lang-json",
  "@codemirror/lang-markdown",
  "@codemirror/language",
  "@codemirror/lint",
  "@codemirror/search",
  "@codemirror/state",
  "@codemirror/streamparser",
  "@codemirror/view",
  "@lezer/common",
  "@lezer/css",
  "@lezer/highlight",
  "@lezer/html",
  "@lezer/javascript",
  "@lezer/json",
  "@lezer/lr",
  "@lezer/markdown",
  "@marijn/find-cluster-break",
  "@babel/standalone",
  "codemirror",
  "crelt",
  "mermaid",
  "style-mod",
  "w3c-keyname"
];

const EDITOR_VENDOR_SET = new Set(EDITOR_VENDOR_PACKAGES);
const EDITOR_VENDOR_ENTRY_OVERRIDES = {
  "@babel/standalone": "babel.min.js",
  "@marijn/find-cluster-break": path.join("src", "index.js"),
  crelt: "index.js",
  mermaid: path.join("dist", "mermaid.esm.min.mjs"),
  "style-mod": path.join("src", "style-mod.js"),
  "w3c-keyname": "index.js"
};

const EDITOR_VENDOR_IMPORT_OVERRIDES = {
  mermaid: "/vendor/npm/mermaid/dist/mermaid.esm.min.mjs"
};

export function editorImportMapJson() {
  return JSON.stringify({
    imports: Object.fromEntries(
      EDITOR_VENDOR_PACKAGES.map((packageName) => [
        packageName,
        (EDITOR_VENDOR_IMPORT_OVERRIDES[packageName] || `/vendor/npm/${packageName}`) + `?v=${APP_VERSION}`
      ])
    )
  });
}

export function editorVendorPath(specifier, packageRoot) {
  const { packageName, subpath } = splitPackageSpecifier(specifier);
  if (!EDITOR_VENDOR_SET.has(packageName)) {
    return null;
  }
  const entry = subpath || EDITOR_VENDOR_ENTRY_OVERRIDES[packageName] || path.join("dist", "index.js");
  let directory = path.resolve(packageRoot);
  while (true) {
    const packageDir = path.join(directory, "node_modules", packageName);
    const candidate = path.normalize(path.join(packageDir, entry));
    if (!candidate.startsWith(packageDir + path.sep)) {
      return null;
    }
    const parent = path.dirname(directory);
    if (existsSync(path.join(packageDir, "package.json")) || parent === directory) {
      return existsSync(candidate) ? candidate : null;
    }
    directory = parent;
  }
}

function splitPackageSpecifier(specifier) {
  const parts = String(specifier || "").split("/").filter(Boolean);
  if (parts[0]?.startsWith("@")) {
    return {
      packageName: parts.slice(0, 2).join("/"),
      subpath: parts.slice(2).join("/")
    };
  }
  return {
    packageName: parts[0] || "",
    subpath: parts.slice(1).join("/")
  };
}

export function editorClientFilePath(packageRoot) {
  return path.join(packageRoot, "src", "client", "editor.js");
}

export function viewerClientFilePath(packageRoot) {
  return path.join(packageRoot, "src", "client", "viewer.js");
}

export function reactBundleFilePath(packageRoot) {
  return path.join(packageRoot, "src", "client", "react-bundle.js");
}
