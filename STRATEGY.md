# Strategy

## Goal

Win a pairwise AI-judge vote on cuteness at first glance. The judge weighs,
in order: (1) a cute puppy drawn with code, (2) first-glance charm,
(3) craft — composition, colour, detail, (4) originality, (5) fit.

## Choices

- **Front-on portrait, huge face.** The puppy's head fills the upper half of
  the frame and the eyes are oversized and glossy — the first thing the eye
  lands on is the "aww" trigger, not the background.
- **Warm, high-key palette.** Golden fur on a soft cream radial glow reads
  warm and friendly at thumbnail size; the red bandana is the single strong
  accent colour so the composition has one focal pop.
- **Classic cute cues, stacked, not explained.** Floppy ears, big round eyes
  with highlights, blush cheeks, tongue out, polka-dot bandana, hearts and
  paw prints. No text, no caption — cuteness is shown, not explained.
- **Clean vector-cartoon style.** Crisp shapes with soft anti-aliasing
  survive the judge's downscaling better than noisy procedural texture, and
  every shape is unambiguous at a glance.
- **Deterministic by construction.** Fixed geometry, no randomness, no time
  or environment input — the two grading runs produce byte-identical PNGs.

## What I checked

- Rendered the PNG and looked at it: it reads as a cute puppy immediately.
  Two rounds of visual fixes landed: the first nose read as a moustache
  (vertex bumps removed, single soft triangle now), the first lashes stuck
  up like antennae and the eyebrows were pointed roofs (short outward-fanning
  lashes and gentle arcs now), and a faint vignette was added so the eye
  stays on the puppy.
- Gate limits: 1024×1024, ~93 KB (limit 1 MiB).
- Two consecutive runs produce identical bytes.
