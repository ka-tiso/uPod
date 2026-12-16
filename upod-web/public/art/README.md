# Background artwork

The menu plays these behind itself, cross-fading every few seconds.

1. Put image files in this folder (`upod-web/public/art/`).
2. List them in `art.json` under `"art"`, as paths from the site root:

```json
{ "art": ["/art/listening-01.jpg", "/art/listening-02.jpg"] }
```

Notes:

- **Landscape, large.** They are shown full-bleed, so 2000px wide or more.
  Anything smaller will look soft on a desktop monitor.
- **Dark or busy is fine.** A scrim sits over them and the menu is on the
  left, so detail on the left third will be mostly hidden anyway.
- **Order is play order.** One image is allowed; it simply holds.
- Leaving the list empty is a supported state — the menu uses a generated
  backdrop instead, so the site never looks broken for want of art.
