# SPACE107: three-reference front wearing test

## Actual result

One nano-banana operation succeeded:
`bb69355e-1e1f-41a8-883d-59860d2a4333`.
Actual cost was not returned. No video or multiview calls.

The submitted references were clean front identity, independent grey bag, and
new schematic wearing guidance derived from the previous front diagram.
The new schematic explicitly puts the complete hand below the bag.
SPACE106's failed output was not used as reference.

The exact prompt, three ordered reference hashes, output hash, audit linkage,
and unchanged formal selected revision were verified by space107-verify.py.
See [verification](space107/verification.json).

## Manual visual assessment

- Front-facing identity and beige/dark clothing are broadly retained.
- Shoulder side corrected: viewer right / anatomical left.
- One bag and a distinct shoulder strap are visible.
- Sleeve, wrist and hand appear continuous in front of opaque bag fabric.
  The enlarged image does not show the previous obvious hand/cloth merge.
- The hand still overlaps the bag face; the instruction to place the complete
  hand below the bag bottom failed.

Normal foreground overlap does not itself establish penetration. This result
looks more plausible, but does not demonstrate full spatial instruction compliance
or guarantee consistency in another view. The prompt and reference set both
changed, so the effect cannot be attributed solely to adding a guide.

Retain as an improved candidate without formal adoption. Do not require a
below-bag hand as a universal production rule: it was a diagnostic device to make
the silhouettes easy to inspect. Production acceptance must inspect continuous
limb boundaries, plausible foreground/background order and the absence of cloth
crossing a limb, rather than reject every hand/bag overlap.
