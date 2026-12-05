# Draw the Cutest Puppy

A program that draws one cute puppy image with code — no photo, no copied
artwork, no network — and writes it to `/output/entry.png`.

## Run

```sh
node main.ts
```

Requires Node 22.18+ (native TypeScript support). Pure Node stdlib only
(`node:zlib`, `node:fs`); nothing to install.

## What it draws

A golden cartoon puppy sitting front-on and looking straight at the viewer:
oversized glossy eyes with highlights and lashes, big floppy caramel ears, a
soft cream muzzle with a pink tongue peeking out, pink blush cheeks, a red
polka-dot bandana, and little paws — on a warm cream background scattered
with hearts, paw prints and sparkles.

## How it works

`main.ts` is a tiny software rasterizer built on signed distance functions
(circles, ellipses, rotated ellipses, capsules, rounded rectangles) with
1-pixel analytic anti-aliasing, plus a small polygon filler for the bandana,
tuft, hearts and nose. The scene is composited into a 1024×1024 RGBA buffer
and encoded as a PNG by a hand-written writer (zlib deflate + CRC32), so the
whole program is a single self-contained file.

The output is fully deterministic: run it twice and the bytes are identical.

## Verification (checked 2026-12-06)

- `node main.ts` exits 0 in ~0.8 s and writes a valid 1024×1024 PNG of
  ~93 KB (gate: ≤ 1 MiB, ≤ 1024×1024).
- Two consecutive runs produce byte-identical output (same sha256).
- The rendered image was inspected visually: it reads as a cute puppy at
  first glance — big glossy eyes, floppy ears, tongue out, red bandana.
