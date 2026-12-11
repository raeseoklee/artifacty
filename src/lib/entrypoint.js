import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// True when the module at metaUrl is the script Node was asked to run.
// npm installs the artifacty and artifacty-mcp commands as symbolic links,
// and Node sets process.argv[1] to the link while import.meta.url names the
// real file, so both sides are resolved before they are compared. Resolving
// also avoids comparing differently encoded URLs for paths with spaces or
// non-ASCII characters.
export function isMainModule(metaUrl, scriptPath = process.argv[1]) {
  if (!scriptPath) return false;
  try {
    return realpathSync(scriptPath) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
