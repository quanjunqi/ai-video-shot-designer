# SPACE105 isolated front wearing test

Date: 2026-12-13. Blocked; no output and no visual acceptance.

- Clean front view is an unmirrored 416x624 crop of SPACE103B, uploaded as a
  separate candidate via BFF; metadata and content SHA were verified.
- Independent grey bag remains reference 2. The new prompt preserves its
  continuous shoulder strap design rather than specifying two handles.
- One immutable nano-banana operation was submitted through execution:
  task `00be7208-7bb9-407a-bb5e-9d5ce7a6b33a`, audit 1317 failed,
  error `UPSTREAM_HTTP_402` during submitting.
- Gateway-stored prompt, ratio and both actual reference byte hashes were
  checked. See `space105/failure-verification.json`.
- HTTP 402 indicates a payment-related rejection; the exact balance, quota,
  channel policy and actual charge are not established by this response.
- No new image, automatic retry, production adoption or video generation.

After the channel payment issue is resolved, this failed operation must remain
in history. Any replacement must have its own persisted intent and audit.
First establish a visually correct front wearing candidate, then derive and
review left/back/right views before testing different real shot orientations.

Validation for this diagnostic work: Python AST checks and actual upload,
reference, gateway-result and audit readback. No application source was changed;
frontend gate/backend suites were not rerun.
