# Multi-view references: research and project decision

Research date: 2026-12-13. Official pages were fetched directly over HTTP.
The web search tool returned no usable results. Public marketing claims below
describe available features, not independently measured quality.

## Public evidence

| Source | Verified public description | What it does not establish |
| --- | --- | --- |
| [Xiaoyunque asset canvas manual](https://www.xiaoyunque.com/tutorials/short-drama-agent-canvas) | Documents character three-view tools, character/scene nodes with reference links, child appearances, and applying images back to assets for storyboard use. | No public evidence retrieved for its internal anatomical-side, contact or occlusion checks. |
| [Jimeng](https://jimeng.jianying.com) | Public homepage describes multi-image fusion on a canvas, local repaint, erase, cutout and layer editing. | Does not establish automatic geometric correctness or a documented character turnaround contract. |
| [Seedream 4.0](https://seed.bytedance.com/en/seedream4_0) | Official model page describes multiple reference inputs and several outputs, plus reference consistency. | A model capability page is not evidence of Jimeng's exact workflow or our gateway's API support. |
| [Runway Gen-4](https://runwayml.com/research/introducing-runway-gen-4) | Describes regenerating referenced elements from different perspectives and positions, consistent characters/objects and coverage. | Does not demonstrate that a bag stays on the intended anatomical shoulder in every generation. |
| [Google image generation](https://ai.google.dev/gemini-api/docs/image-generation) | Documents combining reference images and character consistency. | Our provider's `nano-banana` alias is not proof of a particular Gemini model/version or every documented feature. |
| [LibTV](https://www.liblib.tv/) | Public homepage exposes projects, assets, canvas/dialogue creation and reference upload for Agent skills. | Does not document the exact multi-view selection or anatomical-side controls. |

LibTV's correct homepage was found through the repository's previous research
and fetched again. The initially attempted `www.liblib.art/libtv` route was
incorrect and returned 404. Do not attribute undocumented controls to LibTV.
The [Jimeng studio manual](https://jimeng.jianying.com/tutorials/drama-studio/product-manual)
was also re-read: it describes managing reusable assets and checking key shots.

## Decision for this project

Use a reviewed library of separate views, with optional wearing variants.
This is a project proposal informed by the features above, not a claim that
every listed platform implements this exact architecture.

1. **Clean character views:** front, anatomical left, back, anatomical right.
   Preserve identity, clothing, proportions and material. Exclude the bag.
   A sheet is convenient for joint inspection; production needs individually
   addressable views and must not treat the sheet as four people.
2. **Independent prop:** retain the existing bag asset. Add another view only
   when its reverse/handle construction is genuinely needed. Never fabricate
   a permanent unseen design from a mirrored front image.
3. **Wearing variant:** link the reviewed character and bag versions, with
   anatomical left shoulder, handle contact and bag between torso and arm.
   It is optional state. Removing/changing the bag must not require changing
   the character's identity asset.
4. **Shot reference selection:** explicitly choose the nearest reviewed view
   based on intended visible body orientation. A camera compass heading alone
   is insufficient. Use one primary view, adding another only when it resolves
   hidden appearance. Keep pose/layout guidance separate.
5. **Transport:** compile numbered image responsibilities from the actual ordered
   array. Do not reuse source-pose instructions when requesting a new angle.
   Reference limits and unsupported modes remain checked before submission.
6. **Version and review:** each view records identity/prop source versions,
   anatomical view, image hash, generation operation and review result.
   Source changes invalidate downstream approval. A technical success is not
   a passed image; failed views remain diagnostic candidates.

Suggested future asset controls: "Views" under the existing character asset,
four angle thumbnails, and a separate wearing-variant selector. This is not
an approved UI prototype or an implemented production feature.

## Integration points inspected in the repository

- `apps/web/src/types/index.ts`: existing assets and versions provide the
  entity/version foundation. View identity must be explicit metadata, not
  inferred from filenames or image order.
- `apps/web/src/stores/useAssetStore.ts`: existing `profile_snapshot` handling
  can carry source provenance, but a production view-set contract still needs
  validation and persistence design. Do not silently label an existing
  three-quarter picture as a front view.
- `apps/web/src/lib/keyframe-prompt.ts`: current reference captions compile
  semantic responsibilities into text; the gateway has an ordered reference
  URL array, not hard role/pose controls. Add the chosen view and its limited
  purpose here when production support is implemented.
- Keep shot body orientation, prop continuity and reference choice consistent.
  Do not use an asset view selector to overwrite the script's shot blocking.
- Start with explicit selection of reviewed views. Automatic angle selection
  is a later feature: world/camera direction is not a sufficient substitute
  for visible body orientation and must not invent missing pose information.

## Quality test

First inspect all clean views together for collar, jacket length, pockets,
hair silhouette, belt, shoes, proportions and absence of bag/straps. Front and
back must actually be front and back, not four three-quarter poses.
Then inspect a wearing variant across front, left and back for the same
anatomical shoulder, strap endpoints, one bag and plausible arm overlap.
Do not mirror a view to repair a shoulder error.

Finally test two different shot orientations with the reviewed references,
then actual video. Do not infer video continuity or contact geometry from
turnaround quality alone. Generated views are not a reconstructed 3D asset.

## Actual calls and limits

- SPACE102: original submitted task queried, delivered and verified;
  audit 1302 succeeded. Image still shows a three-quarter pose and the bag
  on the wrong side. Rejected as a front baseline.
- SPACE103: one clean four-view diagnostic prepared with only the original
  clean identity reference. No bag or conflicting front-pose guide.
  Execution reported unknown without a task ID. Investigation established a
  local pre-submit rejection: the live config permits only `2:3`, whereas
  the intent requested `3:2`; `validateRaster` rejects this before any model
  submission. Gateway query found zero tasks for the operation. Audit 1305
  retains its original unknown status; no history was overwritten.
- SPACE103B: a new, supported `2:3` two-by-two sheet request was then accepted,
  task `b405b2a9-ee7d-4192-b751-f4dcdf41b589`. This is the only new request
  accepted by the generation gateway for the multi-view test.
  Delivered successfully; execution audit 1306. Actual prompt, single identity
  reference bytes, original PNG hash and audit were verified.
  Inspection found actual front/back and two profile views, empty hands and
  no bag/strap. Collar, black shirt, trousers and shoes are broadly coherent.
  Hair fringe and jacket detail/length need source-identity approval; unseen
  back details are generated hypotheses, not established script facts.
  Four separate crops are saved under `space103b/views/` with a crop/hash
  manifest. No mirroring or image repaint was used. This is a reference
  candidate; wearing consistency and downstream shot/video quality remain untested.
- No production reference selection or formal adoption changed by this study.
