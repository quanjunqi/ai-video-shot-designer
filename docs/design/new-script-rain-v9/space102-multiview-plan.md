# Front baseline and multiple views

The previous request locked the character source's side pose while supplying a front schematic. This is a concrete instruction conflict; it does not prove the sole cause of all previous failures.

## Asset structure proposed for this project

- Clean character identity: separate from bags and other replaceable props. Preserve identity, clothes, style and source version.
- Independent prop: stable bag appearance, handles, material and colour. A standalone bag reference does not establish how it is worn.
- Wearing relationship: character ID + prop ID + anatomical side + shoulder contact + bag position + arm occlusion. This is a reusable optional wearing variant, not permanent identity.
- Reviewed view images: front first, then left side and back as needed. Record actual anatomical view, references and review status. Each view must be inspected before it serves as another view's evidence.

## Review sequence

1. Produce one front view using original clean identity, independent bag and front wearing diagram. Remove the side-pose lock explicitly.
2. Inspect face/clothes, front orientation, left shoulder on screen right, bag between arm and body, one bag, empty hands and independent collar/strap.
3. After front approval, derive an anatomical left-side view and a back view from that reviewed baseline, retaining the separate prop and identity references. Check strap endpoints and bag side across views.
4. For each shot, provide only the relevant reviewed angle plus any necessary separate prop and pose/layout reference, with distinct responsibilities.

These generated images are reference evidence, not a reconstructed 3D asset or a guarantee of geometric consistency. An incorrect front view cannot become valid merely by being included in a multi-view sheet.

SPACE102 performs step 1 only. Multiple view generation, UI changes and production adoption are not claimed.
