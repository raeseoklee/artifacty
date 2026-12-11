// Resizable workspace sidebar. Pure helpers come first so the server render and
// the tests share the limits; the controller at the end only runs in a browser.
export const SIDEBAR_WIDTH_KEY = "artifacty.sidebar-width";
export const SIDEBAR_WIDTH_DEFAULT = 228;
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 480;
export const SIDEBAR_WIDTH_VIEWPORT_SHARE = 0.45;
export const SIDEBAR_WIDTH_STEP = 16;

// Clamps to 200-480 px, and to 45% of the viewport when that is narrower.
export function clampSidebarWidth(value, viewportWidth = Infinity) {
  const number = Number(value);
  if (!Number.isFinite(number)) return SIDEBAR_WIDTH_DEFAULT;
  const share = Number.isFinite(viewportWidth) && viewportWidth > 0 ? Math.floor(viewportWidth * SIDEBAR_WIDTH_VIEWPORT_SHARE) : Infinity;
  const max = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, share));
  return Math.min(max, Math.max(SIDEBAR_WIDTH_MIN, Math.round(number)));
}

// A stored value is a plain integer inside the limits; anything else is ignored.
export function parseStoredSidebarWidth(raw) {
  if (typeof raw !== "string" || !/^\d{1,4}$/.test(raw.trim())) return null;
  const number = Number(raw.trim());
  return number >= SIDEBAR_WIDTH_MIN && number <= SIDEBAR_WIDTH_MAX ? number : null;
}

// Returns the new width for a key press, or null when the key is not handled.
export function sidebarWidthForKey(key, current, viewportWidth = Infinity) {
  if (key === "ArrowLeft") return clampSidebarWidth(current - SIDEBAR_WIDTH_STEP, viewportWidth);
  if (key === "ArrowRight") return clampSidebarWidth(current + SIDEBAR_WIDTH_STEP, viewportWidth);
  if (key === "Home") return SIDEBAR_WIDTH_MIN;
  if (key === "End") return clampSidebarWidth(SIDEBAR_WIDTH_MAX, viewportWidth);
  return null;
}

export function enhanceSidebarResize(document, storage, viewport = () => globalThis.innerWidth) {
  const handle = document.querySelector("[data-sidebar-resize]");
  if (!handle) return;
  const root = document.documentElement;
  const limit = () => clampSidebarWidth(SIDEBAR_WIDTH_MAX, viewport());
  const read = () => {
    try { return parseStoredSidebarWidth(storage?.getItem(SIDEBAR_WIDTH_KEY)); } catch { return null; }
  };
  const apply = (width, persist) => {
    const next = clampSidebarWidth(width, viewport());
    root.style.setProperty("--sidebar-width", `${next}px`);
    handle.setAttribute("aria-valuenow", String(next));
    handle.setAttribute("aria-valuemax", String(limit()));
    if (persist === "save") { try { storage?.setItem(SIDEBAR_WIDTH_KEY, String(next)); } catch { /* The width still applies to this page. */ } }
    if (persist === "reset") { try { storage?.removeItem(SIDEBAR_WIDTH_KEY); } catch { /* The width still applies to this page. */ } }
    return next;
  };
  const current = () => Number(handle.getAttribute("aria-valuenow")) || SIDEBAR_WIDTH_DEFAULT;
  apply(read() ?? SIDEBAR_WIDTH_DEFAULT);

  let drag = null;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== undefined && event.button !== 0) return;
    drag = { id: event.pointerId, startX: event.clientX, startWidth: current() };
    try { handle.setPointerCapture(event.pointerId); } catch { /* Captured pointers are optional. */ }
    handle.classList.add("is-dragging");
    root.setAttribute("data-sidebar-resizing", "");
    event.preventDefault();
  });
  handle.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    apply(drag.startWidth + event.clientX - drag.startX);
  });
  const finish = event => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    handle.classList.remove("is-dragging");
    root.removeAttribute("data-sidebar-resizing");
    apply(current(), "save");
  };
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("dblclick", () => apply(SIDEBAR_WIDTH_DEFAULT, "reset"));
  handle.addEventListener("keydown", event => {
    const next = sidebarWidthForKey(event.key, current(), viewport());
    if (next === null) return;
    event.preventDefault();
    apply(next, "save");
  });
  // A narrower window can no longer hold the saved width.
  globalThis.addEventListener?.("resize", () => apply(current()));
  // Another tab changed the width.
  globalThis.addEventListener?.("storage", event => {
    if (event.key === SIDEBAR_WIDTH_KEY || event.key === null) apply(read() ?? SIDEBAR_WIDTH_DEFAULT);
  });
}

if (typeof document !== "undefined") {
  let storage;
  try { storage = globalThis.localStorage; } catch { /* Storage can be blocked by browser policy. */ }
  enhanceSidebarResize(document, storage);
}
