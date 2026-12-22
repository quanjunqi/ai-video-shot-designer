# SPACE104 wearing multi-view test

Date: 2026-12-13. Diagnostic candidates only; production selection unchanged.

## Inputs and transmission

The clean SPACE103B sheet was uploaded as a separate BFF candidate asset and
read back with the original SHA256. The independent grey canvas bag remained a
separate reference. Both requests used nano-banana, 2:3, through audited execution.
Actual upstream reference bytes/order and prompt were verified without recording
signed URLs.

## Requests

- SPACE104 task `ed63f9ae-6233-471a-bc63-44c9ca37b611`, audit 1311:
  terminal upstream failure, no image. Only generic `UPSTREAM_TASK_FAILED`
  was exposed. No evidence establishes billing or the underlying cause.
  Failed intent and audit were preserved.
- SPACE104B task `da50e464-28c8-401b-8c3e-91d50547d758`:
  separate replacement after the verified terminal failure, not an unknown-task
  resend. One image delivered; see `space104b/verification.json`.

## Visual inspection: rejected

- Front view omitted both bag and strap.
- Back view put the bag on screen right, the character's anatomical right,
  contrary to the requested anatomical left.
- Both profiles exposed the bag on the near side; they do not establish a
  consistently left-worn bag.
- Collar remains broadly separate and the four orientations are preserved.
  These partial improvements do not outweigh the wearing errors.
- The submitted prompt also incorrectly specified two handles, while the
  source visually shows one continuous shoulder strap. That conflict must
  be removed; this test cannot isolate model limitations from prompt errors.

Multi-view layout by itself does not enforce cross-view geometry. Do not crop
these wearing views into approved references. No mirroring/repainting or
production asset replacement occurred.

## Next diagnostic

SPACE105 isolates the clean front crop plus independent bag, preserves the
source strap design, and checks the front wearing state before any further
cross-view expansion. Single-view success would still not prove multi-view
consistency or downstream shot/video quality.
