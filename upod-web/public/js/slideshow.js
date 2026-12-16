// upod-web/public/js/slideshow.js
// The artwork playing behind the menu.
//
// Reads /art/art.json — a plain list of image paths — and cross-fades
// through them. There is deliberately no art in the repo yet: the file
// ships empty, the stage keeps its generated backdrop, and dropping
// images in is the only step needed to turn it on. A missing or empty
// manifest is a normal state here, not an error.

const MANIFEST = "/art/art.json";
const HOLD_MS = 7000;      // how long a slide stays before the next fades in
const FADE_MS = 1600;      // must match the CSS transition on .slide

// Only preloaded images are ever shown. Fading to a half-loaded JPEG is
// worse than staying on the one already up.
function preload(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(src);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function startSlideshow(stage) {
  if (!stage) return { count: 0 };

  let list = [];
  try {
    const res = await fetch(MANIFEST, { cache: "no-cache" });
    if (res.ok) {
      const doc = await res.json();
      list = Array.isArray(doc) ? doc : Array.isArray(doc?.art) ? doc.art : [];
    }
  } catch {
    // No manifest, bad JSON, offline: the generated backdrop stands in.
  }

  const sources = list
    .map((e) => (typeof e === "string" ? e : e?.src))
    .filter(Boolean);
  if (!sources.length) return { count: 0 };

  const loaded = (await Promise.all(sources.map(preload))).filter(Boolean);
  if (!loaded.length) return { count: 0 };

  stage.classList.remove("empty");

  // Two layers, swapped: one showing, one fading in over it.
  const layers = [document.createElement("div"), document.createElement("div")];
  for (const l of layers) {
    l.className = "slide";
    stage.appendChild(l);
  }

  let i = 0;
  let front = 0;
  layers[front].style.backgroundImage = `url("${loaded[0]}")`;
  layers[front].classList.add("on");

  if (loaded.length === 1) return { count: 1 };

  // Honour a reduced-motion preference by not cycling at all: one still
  // image is the quiet version of this, not a faster one.
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return { count: loaded.length, still: true };
  }

  setInterval(() => {
    i = (i + 1) % loaded.length;
    const back = 1 - front;
    layers[back].style.backgroundImage = `url("${loaded[i]}")`;
    layers[back].classList.add("on");
    layers[front].classList.remove("on");
    front = back;
  }, HOLD_MS + FADE_MS);

  return { count: loaded.length };
}
