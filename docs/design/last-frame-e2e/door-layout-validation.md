# Door layout reference validation

## Scope

Continue the rejected S2 opening investigation without changing the screenplay,
the reviewed camera plan, or any adopted production media. These are asset
candidates, not production approvals.

The new perspective sketch projects the declared layout from an exterior
inspection viewpoint. It is deliberately not the S2 camera: it does not prove
S2 body occlusion, field of view, hand visibility or photo readability.

## Actual calls

| Attempt | Model | References | Observation | Result |
| --- | --- | --- | --- | --- |
| v5 | nano-banana | Layout sketch + approved interior material image | Both leaves open, but right leaf oblique; extra side glazing and enclosed exterior appearance | Rejected |
| v6 | nano-banana | Same sketch; materials described in text | Right leaf still oblique with extra panel; flatter rendering | Rejected |
| v7 | gpt-image-2 | Exact v6 prompt and sketch; same requested parameters | Much closer to sketch silhouette: clear aperture, left projecting leaf and right wall-aligned panel | Structural candidate only |

v6 and v7 have the same complete prompt hash and reference media hash.
Model-center receipt confirms reference counts 2/1/1 and exact saved prompts.
This is not a captured provider request trace, nor proof that the two providers
interpret resolution or parameters identically. Requested 16:9 does not mean
identical delivered dimensions.

## Remaining defects and limits

- v7 has stronger warm sunlight than the approved neutral/cool exterior look.
- v7's right-panel handle/hinge details do not establish mechanically correct
  180-degree operation. No door motion is approved from this still.
- Material consistency with the approved interior has not passed a joint review.
- No new S2 image has tested concealed key or photo opening orientation.
- No candidate has renewed the old planning-reference credentials.
- No end frame or video was generated from these candidates.

## Findings

Removing the interior image alone did not correct nano-banana's topology in
this sample. The exact-input model comparison improved the visible silhouette,
but one output cannot establish reliable success rates or explain provider
internals. Reference-role prose is not an enforced geometry interface.

The next useful asset test is a narrowly scoped material/light alignment of
the v7 candidate, explicitly checking that the improved structure survives.
It must remain a new versioned candidate. Acceptance requires a joint review
with the interior and the unchanged scene layout, followed by genuine planning
reference revalidation. Do not silently rewrite the old plan's basis or review
signature to make a new scene appear approved.

## Evidence

- `exterior-door-state-v5/layout.json` and `door-layout.png`
- `exterior-door-state-v5/review.json`
- `exterior-door-state-v6/review.json`
- `exterior-door-state-v7/comparison.json` and `review.json`
- `door-layout-input-diagnostic.json`

## Light and hardware follow-up

v8 (asset version21): reduced golden cast; right-panel hardware remained ambiguous.
v9 (version23): corrected hinge/handle side but changed leaf angle and aperture; rejected.
v10 (version25): explicit hardware sketch improved silhouette and hardware placement. Exterior context looks like an interior entry area and visible interior shelving is missing; full scene not accepted.

Three calls used GPT-image-2 through execution with persisted/read-back intents; received reference counts 2/1/1 and saved prompts match model-center receipt. This is not a provider wire trace or proof of hard control. No new S2, end frame or video; old planning credentials remain stale. Evidence: exterior-door-state-v8/v9/v10 review.json and exterior-revision-input-diagnostic.json.

## Outdoor boundary follow-up

v11 (asset version27): one GPT-image-2 call with current exterior geometry and approved interior material references. Outdoor stone paving, threshold and facade now separate from the interior; door hardware/silhouettes retained. Baseline-only approval saved/read back. Not S2 visibility or full geometry proof. New layout stage uses current references but is held before strategy for director alignment and joint review; old coordinates/signatures untouched.
