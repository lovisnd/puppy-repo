// Draw the Cutest Puppy — a program that draws ONE cute puppy image to /output/entry.png
// Pure Node 22 stdlib only (node:zlib + node:fs). No network, no external deps.
// Technique: a tiny software rasterizer over a signed-distance-function scene,
// rendered at 1024x1024 with analytic anti-aliasing, then encoded as PNG by hand.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------------------
// Pixel buffer + alpha compositing
// ---------------------------------------------------------------------------
const px = new Uint8ClampedArray(W * H * 4);

type RGBA = [number, number, number, number]; // 0-255, alpha 0-255

function blend(i: number, c: RGBA): void {
  const a = c[3] / 255;
  if (a <= 0) return;
  if (a >= 1) {
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
    px[i + 3] = 255;
    return;
  }
  const inv = 1 - a;
  px[i] = c[0] * a + px[i] * inv;
  px[i + 1] = c[1] * a + px[i + 1] * inv;
  px[i + 2] = c[2] * a + px[i + 2] * inv;
  px[i + 3] = 255;
}

// ---------------------------------------------------------------------------
// Signed distance functions (distance in pixels; negative = inside)
// ---------------------------------------------------------------------------
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (d: number) => clamp(0.5 - d, 0, 1); // 1px anti-aliased edge

function sdCircle(x: number, y: number, cx: number, cy: number, r: number): number {
  return Math.hypot(x - cx, y - cy) - r;
}

function sdEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  // Approximate ellipse SDF (iq's approximation): good enough for soft shapes.
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  const k = Math.hypot(dx, dy);
  if (k === 0) return -Math.min(rx, ry);
  return ((k - 1) * Math.min(rx, ry)) / (0.5 + 0.5 * Math.min(rx, ry) / Math.max(rx, ry) + 0.5);
}

function sdRotEllipse(
  x: number, y: number, cx: number, cy: number, rx: number, ry: number, ang: number,
): number {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const dx = x - cx;
  const dy = y - cy;
  return sdEllipse(cx + dx * c + dy * s, cy - dx * s + dy * c, cx, cy, rx, ry);
}

function sdSegment(x: number, y: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function sdRoundRect(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

// Fill every pixel in the bounding box whose SDF is <= 0 (with 1px AA).
function drawSdf(
  sdf: (x: number, y: number) => number,
  minX: number, minY: number, maxX: number, maxY: number,
  color: RGBA,
): void {
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(W - 1, Math.ceil(maxX));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const a = smooth(sdf(x + 0.5, y + 0.5));
      if (a > 0) blend((y * W + x) * 4, [color[0], color[1], color[2], color[3] * a]);
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, color: RGBA): void {
  drawSdf((x, y) => sdEllipse(x, y, cx, cy, rx, ry), cx - rx - 2, cy - ry - 2, cx + rx + 2, cy + ry + 2, color);
}

function circle(cx: number, cy: number, r: number, color: RGBA): void {
  drawSdf((x, y) => sdCircle(x, y, cx, cy, r), cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2, color);
}

function rotEllipse(cx: number, cy: number, rx: number, ry: number, angDeg: number, color: RGBA): void {
  const ang = (angDeg * Math.PI) / 180;
  const ex = Math.abs(rx * Math.cos(ang)) + Math.abs(ry * Math.sin(ang));
  const ey = Math.abs(rx * Math.sin(ang)) + Math.abs(ry * Math.cos(ang));
  drawSdf((x, y) => sdRotEllipse(x, y, cx, cy, rx, ry, ang), cx - ex - 2, cy - ey - 2, cx + ex + 2, cy + ey + 2, color);
}

// Thick line with round caps (a capsule).
function line(x1: number, y1: number, x2: number, y2: number, width: number, color: RGBA): void {
  const r = width / 2;
  const minX = Math.min(x1, x2) - r - 2;
  const maxX = Math.max(x1, x2) + r + 2;
  const minY = Math.min(y1, y2) - r - 2;
  const maxY = Math.max(y1, y2) + r + 2;
  drawSdf((x, y) => sdSegment(x, y, x1, y1, x2, y2) - r, minX, minY, maxX, maxY, color);
}

// Filled polygon (even-odd), 2x2 supersampled for smooth edges.
function polygon(points: [number, number][], color: RGBA): void {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const inside = (x: number, y: number): boolean => {
    let c = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(W - 1, Math.ceil(maxX));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let hits = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        if (inside(x + ox, y + oy)) hits++;
      }
      if (hits > 0) blend((y * W + x) * 4, [color[0], color[1], color[2], (color[3] * hits) / 4]);
    }
  }
}

// Heart outline from the classic parametric heart curve.
function heart(cx: number, cy: number, size: number, color: RGBA): void {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 2;
    const hx = 16 * Math.pow(Math.sin(t), 3);
    const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([cx + (hx / 16) * size, cy - (hy / 16) * size]);
  }
  polygon(pts, color);
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
const C = {
  fur: [242, 201, 138, 255] as RGBA, // golden puppy fur
  furLight: [251, 238, 211, 255] as RGBA, // cream muzzle / chest
  furDark: [210, 154, 91, 255] as RGBA, // floppy ears
  earInner: [185, 127, 69, 255] as RGBA,
  dark: [46, 32, 24, 255] as RGBA, // eyes / nose
  nose: [61, 36, 26, 255] as RGBA,
  tongue: [255, 143, 163, 255] as RGBA,
  tongueDark: [230, 110, 135, 255] as RGBA,
  blush: [255, 157, 176, 150] as RGBA,
  bandana: [232, 93, 93, 255] as RGBA,
  bandanaDark: [205, 70, 70, 255] as RGBA,
  white: [255, 255, 255, 255] as RGBA,
  pink: [255, 170, 190, 255] as RGBA,
  gold: [255, 196, 110, 255] as RGBA,
};

// ---------------------------------------------------------------------------
// Background: warm radial glow + faint polka dots
// ---------------------------------------------------------------------------
function drawBackground(): void {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 512, y - 430) / 760;
      const t = clamp(d, 0, 1);
      const r = 255 - t * 22;
      const g = 233 - t * 40;
      const b = 201 - t * 62;
      const i = (y * W + x) * 4;
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = 255;
    }
  }
  // Faint polka dots.
  for (const [cx, cy, r] of [
    [120, 150, 26], [880, 130, 30], [150, 830, 28], [890, 840, 24],
    [90, 480, 18], [930, 480, 20], [300, 90, 16], [700, 80, 18],
  ] as const) {
    circle(cx, cy, r, [255, 255, 255, 26]);
  }
}

// ---------------------------------------------------------------------------
// Decorations: floating hearts, paw prints, sparkles
// ---------------------------------------------------------------------------
function pawPrint(cx: number, cy: number, s: number, color: RGBA): void {
  ellipse(cx, cy + 6 * s, 13 * s, 10 * s, color);
  circle(cx - 15 * s, cy - 8 * s, 6.5 * s, color);
  circle(cx, cy - 12 * s, 6.5 * s, color);
  circle(cx + 15 * s, cy - 8 * s, 6.5 * s, color);
}

function sparkle(cx: number, cy: number, s: number, color: RGBA): void {
  polygon(
    [[cx, cy - s], [cx + s * 0.28, cy - s * 0.28], [cx + s, cy], [cx + s * 0.28, cy + s * 0.28],
     [cx, cy + s], [cx - s * 0.28, cy + s * 0.28], [cx - s, cy], [cx - s * 0.28, cy - s * 0.28]],
    color,
  );
}

function drawDecor(): void {
  heart(150, 190, 34, [255, 150, 175, 235]);
  heart(872, 205, 26, [255, 170, 190, 220]);
  heart(120, 760, 24, [255, 190, 205, 200]);
  heart(896, 780, 30, [255, 150, 175, 210]);
  pawPrint(215, 905, 1.0, [210, 150, 90, 90]);
  pawPrint(815, 910, 0.9, [210, 150, 90, 90]);
  pawPrint(905, 430, 0.8, [210, 150, 90, 70]);
  pawPrint(105, 420, 0.8, [210, 150, 90, 70]);
  sparkle(255, 300, 16, [255, 220, 130, 230]);
  sparkle(780, 320, 13, [255, 220, 130, 220]);
  sparkle(700, 130, 11, [255, 255, 255, 220]);
  sparkle(320, 130, 10, [255, 255, 255, 210]);
}

// ---------------------------------------------------------------------------
// The puppy
// ---------------------------------------------------------------------------
function drawPuppy(): void {
  // Soft ground shadow.
  ellipse(512, 895, 265, 32, [120, 80, 40, 55]);

  // ---- Body (sitting) ----
  ellipse(512, 705, 215, 185, C.fur);
  ellipse(512, 735, 128, 118, C.furLight); // belly patch

  // Back feet peeking out at the sides.
  ellipse(392, 852, 72, 40, C.fur);
  ellipse(632, 852, 72, 40, C.fur);
  line(392, 838, 392, 862, 5, C.furDark);
  line(632, 838, 632, 862, 5, C.furDark);

  // ---- Ears (behind the head, big and floppy) ----
  rotEllipse(322, 445, 92, 195, 24, C.furDark);
  rotEllipse(702, 445, 92, 195, -24, C.furDark);
  rotEllipse(330, 470, 58, 140, 24, C.earInner);
  rotEllipse(694, 470, 58, 140, -24, C.earInner);

  // ---- Head ----
  ellipse(512, 430, 235, 210, C.fur);

  // Forehead tuft: three little spikes of fur, tall enough to read.
  polygon([[468, 252], [484, 198], [498, 248]], C.fur);
  polygon([[500, 246], [514, 188], [532, 248]], C.fur);
  polygon([[528, 250], [548, 200], [560, 254]], C.fur);

  // ---- Bandana (red, around the neck, under the chin) ----
  polygon([[368, 632], [656, 632], [616, 692], [408, 692]], C.bandana);
  circle(512, 664, 20, C.bandanaDark); // knot
  polygon([[502, 680], [522, 680], [536, 742], [512, 730], [488, 742]], C.bandanaDark); // tails
  for (const [dx, dy] of [[-110, 656], [-48, 668], [48, 668], [108, 654]] as const) {
    circle(512 + dx, dy, 6, [255, 255, 255, 200]);
  }

  // ---- Front paws resting in front ----
  ellipse(452, 828, 58, 62, C.fur);
  ellipse(572, 828, 58, 62, C.fur);
  ellipse(452, 838, 40, 42, C.furLight);
  ellipse(572, 838, 40, 42, C.furLight);
  line(452, 818, 452, 856, 5, C.furDark);
  line(572, 818, 572, 856, 5, C.furDark);

  // ---- Muzzle ----
  ellipse(458, 522, 78, 56, C.furLight);
  ellipse(566, 522, 78, 56, C.furLight);
  ellipse(512, 548, 70, 44, C.furLight);

  // ---- Tongue (happy pant, peeking out) ----
  drawSdf(
    (x, y) => sdRoundRect(x, y, 512, 596, 30, 46, 26),
    478, 552, 546, 646, C.tongue,
  );
  line(512, 566, 512, 632, 5, C.tongueDark);

  // ---- Nose: one soft rounded triangle (no bumps on the top edge) ----
  polygon([[480, 482], [544, 482], [512, 520]], C.nose);
  circle(512, 518, 12, C.nose);
  ellipse(496, 488, 11, 6, [255, 255, 255, 210]); // shine

  // Philtrum + smile.
  line(512, 524, 512, 548, 6, C.nose);
  line(512, 548, 478, 566, 6, C.nose);
  line(512, 548, 546, 566, 6, C.nose);

  // ---- Eyes: huge, round, glossy ----
  for (const ex of [415, 609]) {
    const dir = ex < 512 ? -1 : 1; // lashes fan outward
    circle(ex, 402, 48, C.dark);
    circle(ex - 15, 384, 15, C.white); // big highlight
    circle(ex + 16, 420, 7, [255, 255, 255, 220]); // small highlight
    // Short lashes fanning outward along the top edge.
    line(ex + 28 * dir, 366, ex + 42 * dir, 354, 5, C.dark);
    line(ex + 8 * dir, 356, ex + 12 * dir, 340, 5, C.dark);
    line(ex - 12 * dir, 356, ex - 18 * dir, 340, 5, C.dark);
    // Soft curved eyebrow: a gentle arc, never a pointed roof.
    const browY = 330;
    const browPts: [number, number][] = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      const bx = ex - 32 + 64 * t;
      const by = browY - 8 * Math.sin(t * Math.PI);
      browPts.push([bx, by]);
    }
    for (let i = 0; i < browPts.length - 1; i++) {
      line(browPts[i][0], browPts[i][1], browPts[i + 1][0], browPts[i + 1][1], 6, C.furDark);
    }
  }

  // ---- Blush + freckles ----
  ellipse(356, 508, 44, 26, C.blush);
  ellipse(668, 508, 44, 26, C.blush);
  for (const [fx, fy] of [[430, 540], [448, 552], [594, 540], [576, 552]] as const) {
    circle(fx, fy, 3.5, [150, 100, 60, 160]);
  }

  // Gentle warm vignette: darkens the corners just enough to hold the eye
  // on the puppy instead of the frame edges.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 512, y - 470) / 720;
      if (d > 0.86) {
        const a = clamp((d - 0.86) / 0.3, 0, 1) * 46;
        const i = (y * W + x) * 4;
        px[i] = px[i] * (1 - a / 255) + 150 * (a / 255);
        px[i + 1] = px[i + 1] * (1 - a / 255) + 105 * (a / 255);
        px[i + 2] = px[i + 2] * (1 - a / 255) + 60 * (a / 255);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Tiny PNG writer (truecolour RGBA, filter 0, zlib level 9)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function writePng(path: string): void {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    raw.set(px.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
  console.log(`wrote ${path} (${png.length} bytes, ${W}x${H})`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
drawBackground();
drawDecor();
drawPuppy();
mkdirSync("/output", { recursive: true });
writePng("/output/entry.png");
