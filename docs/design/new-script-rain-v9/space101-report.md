# SPACE101 nano-banana comparison

One new image was generated with PearAPI `nano-banana` through the execution management diagnostic. The prompt, 2:3 ratio and three ordered references exactly match SPACE100. This is a model comparison, not a project default change.

![Banana output](space101/image.png)

The collar and shoulder strap are visibly separate; one grey bag and empty hands remain. The near arm occludes part of the bag. However, the strap is still on the near shoulder, interpreted as the character's right shoulder in this pose, contrary to the requested anatomical left. The bag silhouette also spreads farther behind the body. This single sample does not establish Banana as better overall. Visual acceptance fails and the image is not adopted.

Evidence: `space101/intent.json`, `config.json`, `verification.json`, and original observations. Gateway task `93e9b059-0f0d-4462-a2ce-22aa74a09534`. Original PNG SHA256 `d17902b9dafb1a66ab8569ce4de376fda28444261ae7050477869aeb7f01e056`.

Execution synchronously reserved one immutable audit before submitting. Repeated invocations queried that operation only. Actual gateway input and reference URL bytes were verified against all three source hashes; signed URLs were not persisted in the report or audit. Source assets and the v5/six-revision selection remain unchanged. Formal criteria remain 15/22; video calls 0; actual supplier cost is unknown. Older unknown tasks were not resubmitted.

Engineering checks passed: execution `go build ./...`, `go test ./... -race`, `go vet ./...`. New targeted tests cover lost receipt/query-only recovery, reference order, immutable intent, audit preceding submission, and rejection of non-raster delivery.

The separate Banana configuration remains a diagnostic draft. It has not changed the production image model or existing GPT configuration.
