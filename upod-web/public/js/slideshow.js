// upod-web/public/js/slideshow.js
// The artwork playing behind the menu, and the two things it decides.
//
// Each scene in /art/art.json carries more than an image:
//
//   side   which half of the frame is empty. The panel — logo, menu,
//          sheet — stands there, so it never sits on somebody's face.
//   color  the scene's main colour. Published as --scene, which the
//          logo square, the wordmark's "u", the sheet's border and
//          every accent read from, so the page wears the artwork
//          instead of sitting on top of it.
//
// A missing or empty manifest is a normal state, not an error: the
// stage keeps the flat scene colour and the menu is still perfectly
// usable. Only preloaded images are ever shown — fading to a
// half-loaded photograph looks worse than staying on the one already up.

const MANIFEST = "/art/art.json";
const HOLD_MS = 7000;
const FADE_MS = 1200; // must match the CSS transition on .slide

function preload(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(src);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function startSlideshow({ scene, slides, dots } = {}) {
  if (!scene || !slides) return { count: 0 };

  let list = [];
  try {
    const res = await fetch(MANIFEST, { cache: "no-cache" });
    if (res.ok) {
      const doc = await res.json();
      list = Array.isArray(doc) ? doc : Array.isArray(doc?.art) ? doc.art : [];
    }
  } catch {
    /* no manifest, bad JSON, offline */
  }

  // A bare string is still accepted, from before scenes carried a side
  // and a colour; such a scene simply leaves both as they were.
  const wanted = list
    .map((e) => (typeof e === "string" ? { src: e } : e))
    .filter((e) => e?.src);
  if (!wanted.length) return { count: 0 };

  const ready = await Promise.all(wanted.map((s) => preload(s.src)));
  const scenes = wanted.filter((_, i) => ready[i]);
  if (!scenes.length) return { count: 0 };

  const layers = scenes.map((s, i) => {
    const el = document.createElement("div");
    el.className = "slide";
    el.dataset.i = String(i);
    el.style.backgroundImage = `url("${s.src}")`;
    slides.appendChild(el);
    return el;
  });

  if (dots) {
    dots.innerHTML = "";
    scenes.forEach((s, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", s.name || `Scene ${i + 1}`);
      b.addEventListener("click", () => show(i, true));
      dots.appendChild(b);
    });
  }

  let at = -1;
  let timer = null;

  function show(i, byHand = false) {
    if (i === at) return;
    layers.forEach((l, n) => l.classList.toggle("on", n === i));
    const s = scenes[i];
    // data-side is on .scene, because the veil, the panel and the
    // slide's own drift origin all key off it.
    if (s.side) scene.dataset.side = s.side;
    if (s.color) scene.style.setProperty("--scene", s.color);
    if (dots) [...dots.children].forEach((d, n) => d.setAttribute("aria-current", n === i ? "true" : "false"));
    at = i;
    // Tapping a dot should restart the clock, or the next scene can
    // arrive a moment later and make the tap look ignored.
    if (byHand && timer) {
      clearInterval(timer);
      timer = setInterval(next, HOLD_MS + FADE_MS);
    }
  }
  const next = () => show((at + 1) % scenes.length);

  show(0);
  if (scenes.length === 1) return { count: 1 };

  // Reduced motion gets one still scene rather than a slower carousel:
  // the quiet version of a slideshow is no slideshow.
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return { count: scenes.length, still: true };
  }

  timer = setInterval(next, HOLD_MS + FADE_MS);
  return { count: scenes.length };
}
