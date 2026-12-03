// While presenting, the pointer is a red laser dot: a cursor image, so it moves with the mouse
// without lag, also over book pages (which are iframes, with their own cursor).

const dot =
  "<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>" +
  "<defs><radialGradient id='g'>" +
  "<stop offset='0' stop-color='#fff4f0'/>" +
  "<stop offset='0.16' stop-color='#ff4a3d'/>" +
  "<stop offset='0.3' stop-color='#ff1e12' stop-opacity='0.85'/>" +
  "<stop offset='0.6' stop-color='#ff1200' stop-opacity='0.28'/>" +
  "<stop offset='1' stop-color='#ff0000' stop-opacity='0'/>" +
  "</radialGradient></defs>" +
  "<circle cx='16' cy='16' r='16' fill='url(#g)'/></svg>";

/** A CSS `cursor` value: the dot, its middle at the pointer. */
export const LASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(dot)}") 16 16, crosshair`;

/** Shows or hides the laser over a page inside an iframe, links included. */
export function setLaser(doc: Document, on: boolean) {
  const id = "expedite-laser";
  doc.getElementById(id)?.remove();
  if (!on) return;
  const style = doc.createElement("style");
  style.id = id;
  style.textContent = `html, html * { cursor: ${LASER_CURSOR} !important; }`;
  (doc.head ?? doc.documentElement).append(style);
}
