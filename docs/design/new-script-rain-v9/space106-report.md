# SPACE106: resumed nano-banana front test

## Result

The provider generated one new image successfully after recharge.
Visual acceptance failed; the image is a diagnostic candidate only.

- Task: `30ba401a-d376-426f-af48-895f46a32e83`
- Execution audit: `1319`, success
- Model: `nano-banana`
- New image calls: one; video calls: zero
- Cost: not returned by the task; unknown
- Image: [space106/image.png](space106/image.png)
- Verification: [space106/verification.json](space106/verification.json)

## Observations

The figure is full-body and front-facing, with short black hair, beige jacket
and dark clothing. The grey bag hangs from anatomical right (viewer left),
opposite the prompt's anatomical left / viewer right requirement.
The visible hand/arm and bag region have implausible overlap; this is not
accepted as reliable arm-outside-bag occlusion.

Actual upstream prompt, two ordered reference hashes, output hash, task state
and audit linkage were verified. The correct instruction reaching the model did
not guarantee correct side or physical relationship. One result does not prove
a universal limitation of the model.

The formal project's selected revision remains
`18987d71-aa6d-4f0f-a1e6-b5cd7a3c0a6d`, with six revisions.

## Next validation

Use the user's approved wearing-pose image as explicit spatial guidance,
together with clean identity and bag references where supported. Inspect shoulder
side and arm/bag occlusion on a single front view before expanding to multiview.
If pose guidance is unavailable, prepare it first; repeating the same text-only
spatial constraint is not evidence that geometry will improve.
