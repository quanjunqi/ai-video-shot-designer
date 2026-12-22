# Offline layered media probe

This is a local fixture tool, not an application endpoint. It does not submit
model requests or modify project assets. Do not expose it to untrusted uploads.
Application delivery uses an explicit `psd_zip` configuration and retains the
package as an `other` asset. Parsing is a separate diagnostic operation; there
is no automatic production adoption or entity binding.

Install the pinned dependencies into a dedicated virtual environment:

```powershell
python -m venv <venv-path>
<venv-path>/Scripts/python.exe -m pip install -r scripts/layered-media/requirements.txt
<venv-path>/Scripts/python.exe -B -m unittest discover -s scripts/layered-media -v
```

Inspect a known local package into a new directory:

```powershell
<venv-path>/Scripts/python.exe -B scripts/layered-media/layered_media.py input.zip output `
  --archive-sha256 <expected-zip-sha256> `
  --source-asset-id <source-id> --source-sha256 <source-image-sha256>
```

The source identity and digest are caller declarations; the tool does not fetch
or authenticate that asset. The expected archive digest must come from a trusted
delivery record. The execution service now retains the delivered package digest;
binding that record to this diagnostic launcher remains a manual verification.

For model packages, use the isolated launcher instead of the direct parser:

```powershell
docker build -t shotdesigner/layered-parser:space90 scripts/layered-media
python -B scripts/layered-media/isolated_decode.py input.zip new-output `
  --archive-sha256 <delivery-sha256> `
  --source-asset-id <verified-source-id> --source-sha256 <verified-source-sha256>
```

The image must already exist locally (`--pull=never`). Each parse uses a new
container with no network, a read-only root, an unprivileged user, no capabilities,
1 GiB memory without extra swap, one CPU, 32 processes and a default 90-second
deadline. Timeout and failure force removal; unconfirmed cleanup rejects delivery.
`isolation.json` retains the image ID, enforced limits and outcome. The input is
mounted read-only; only the results directory is writable. The output bind mount
has no independent disk quota, so run this diagnostic on storage with sufficient
space. The parser also enforces archive, canvas and layer pixel budgets.

Exit 0 means `decoded_candidate`, not approval. Exit 2 means a rejected package;
read `manifest.json` for the failure. Invalid command metadata, oversized inputs,
missing input and an existing output directory fail before package processing.
They do not create a rejection directory. Existing outputs are never overwritten.

Outputs retain the original ZIP and, after ZIP validation, original PSD. The
manifest records raw local RGBA PNGs, layer coordinates, bottom-to-top stack
indices, visibility, opacity and SHA256. Opacity is metadata and is not multiplied
into the exported pixels. ICC is not applied; the original PSD retains it.
No composite rendering or narrative entity identification is performed.

Only flat, normal-blend, 8-bit RGB pixel layers are supported. Masks, groups,
clipping, nontrivial blend ranges, effects and unknown layer tags are rejected.
Unsupported layers and partial exports must never be presented as a completed
layer set. Raster extraction alone does not establish appearance fidelity,
correct shoulder attachment, complete hidden surfaces or production readiness.
