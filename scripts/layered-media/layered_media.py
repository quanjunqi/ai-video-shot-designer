"""Offline PSD delivery probe. Not a service or an untrusted-file sandbox."""

import argparse
import hashlib
import io
import json
import re
import stat
import struct
import unicodedata
import zipfile
from dataclasses import dataclass
from pathlib import Path

from psd_tools import PSDImage
from psd_tools.constants import BlendMode, Tag


class Rejected(ValueError):
    pass


@dataclass(frozen=True)
class Limits:
    archive_bytes: int = 64 * 1024 * 1024
    expanded_bytes: int = 256 * 1024 * 1024
    entries: int = 64
    ratio: int = 200
    canvas_pixels: int = 16_000_000
    layer_pixels: int = 64_000_000
    layers: int = 64


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check(condition, code):
    if not condition:
        raise Rejected(code)


def psd_header(data, limits):
    check(len(data) >= 26, "PSD_HEADER_TRUNCATED")
    signature, version, reserved, channels, height, width, depth, mode = (
        struct.unpack(">4sH6sHIIHH", data[:26])
    )
    check(signature == b"8BPS" and version == 1 and reserved == bytes(6),
          "PSD_VERSION_UNSUPPORTED")
    check(depth == 8 and mode == 3 and channels in (3, 4),
          "PSD_COLOR_UNSUPPORTED")
    check(width > 0 and height > 0 and width * height <= limits.canvas_pixels,
          "PSD_CANVAS_LIMIT")
    return width, height


def read_archive(data, limits, psd_index=None, manifest=None):
    """Never extract archive names onto the filesystem."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        check(0 < len(entries) <= limits.entries, "ZIP_ENTRY_LIMIT")
        names, expanded, psds = set(), 0, []
        for entry in entries:
            name = entry.orig_filename
            parts = name.rstrip("/").split("/")
            check(name and "\x00" not in name and "\\" not in name
                  and ":" not in name and not name.startswith("/")
                  and all(part not in ("", ".", "..") for part in parts),
                  "ZIP_UNSAFE_PATH")
            canonical = unicodedata.normalize("NFC", name.rstrip("/")).casefold()
            check(canonical not in names, "ZIP_DUPLICATE_ENTRY")
            names.add(canonical)
            kind = stat.S_IFMT(entry.external_attr >> 16)
            check(kind in (0, stat.S_IFREG, stat.S_IFDIR), "ZIP_SPECIAL_FILE")
            check(not entry.flag_bits & 1, "ZIP_ENCRYPTED")
            check(entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                  "ZIP_COMPRESSION_UNSUPPORTED")
            expanded += entry.file_size
            check(expanded <= limits.expanded_bytes, "ZIP_EXPANDED_LIMIT")
            check(entry.file_size <= max(entry.compress_size, 1) * limits.ratio,
                  "ZIP_RATIO_LIMIT")
            if not entry.is_dir() and name.lower().endswith(".psd"):
                psds.append(entry)
        if manifest is not None:
            manifest["documents"] = [
                {"index": index, "bytes": entry.file_size}
                for index, entry in enumerate(psds)
            ]
        check(1 <= len(psds) <= 4, "ZIP_EXPECT_ONE_PSD")
        check(psd_index is not None or len(psds) == 1, "ZIP_PSD_SELECTION_REQUIRED")
        selected = 0 if psd_index is None else psd_index
        check(isinstance(selected, int) and 0 <= selected < len(psds),
              "ZIP_PSD_SELECTION_INVALID")
        if manifest is not None:
            manifest["selectedDocumentIndex"] = selected
        psd_data = None
        actual_total = 0
        for entry in entries:
            chunks = []
            count = 0
            with archive.open(entry) as stream:
                while chunk := stream.read(1024 * 1024):
                    count += len(chunk)
                    actual_total += len(chunk)
                    check(count <= entry.file_size
                          and actual_total <= limits.expanded_bytes,
                          "ZIP_EXPANDED_LIMIT")
                    if entry is psds[selected]:
                        chunks.append(chunk)
            check(count == entry.file_size, "ZIP_SIZE_MISMATCH")
            if entry is psds[selected]:
                psd_data = b"".join(chunks)
        return psd_data, len(entries)


def export_psd(data, output, manifest, limits):
    width, height = psd_header(data, limits)
    psd = PSDImage.open(io.BytesIO(data))
    check(psd.size == (width, height), "PSD_SIZE_MISMATCH")
    layers = list(psd)
    check(2 <= len(layers) <= limits.layers, "PSD_LAYER_COUNT")
    manifest["psd"] = {
        "file": "original.psd", "sha256": digest(data),
        "width": width, "height": height, "depth": 8, "colorMode": "RGB",
        "iccAppliedToExports": False,
    }
    for index, layer in enumerate(layers):
        left, top, right, bottom = layer.bbox
        item = {
            "id": f"layer-{index:03d}", "name": layer.name, "kind": layer.kind,
            "stackIndex": index, "stackDirection": "bottom_to_top",
            "left": left, "top": top, "width": right - left,
            "height": bottom - top, "visible": layer.visible,
            "opacity": layer.opacity, "status": "pending",
            "entityBinding": None,
        }
        manifest["layers"].append(item)
    total_pixels = 0
    for layer, item in zip(layers, manifest["layers"]):
        if layer.is_group() or layer.kind != "pixel":
            item["status"] = "unsupported"
            raise Rejected("PSD_LAYER_KIND_UNSUPPORTED")
        check(item["width"] > 0 and item["height"] > 0, "PSD_EMPTY_LAYER")
        pixels = item["width"] * item["height"]
        total_pixels += pixels
        check(total_pixels <= limits.layer_pixels, "PSD_LAYER_PIXEL_LIMIT")
        check(layer.blend_mode == BlendMode.NORMAL and layer.fill_opacity == 255
              and not layer.clipping and not layer.has_clip_layers()
              and not layer.has_mask() and not layer.has_vector_mask()
              and not layer.has_effects(),
              "PSD_LAYER_SEMANTICS_UNSUPPORTED")
        # Fail closed on additional PSD semantics. These internals are version-pinned.
        allowed_tags = {Tag.UNICODE_LAYER_NAME, Tag.LAYER_ID, Tag.PROTECTED_SETTING}
        check(set(layer._record.tagged_blocks).issubset(allowed_tags),
              "PSD_LAYER_TAG_UNSUPPORTED")
        ranges = layer._record.blending_ranges
        all_ranges = [ranges.composite_ranges] + (ranges.channel_ranges or [])
        check(all(value is None or value == [(0, 65535), (0, 65535)]
                  for value in all_ranges), "PSD_BLEND_RANGE_UNSUPPORTED")
    # Validate all layer metadata before allocating exported pixel buffers.
    for layer, item in zip(layers, manifest["layers"]):
        image = layer.topil(apply_icc=False)
        check(image is not None and image.size == (item["width"], item["height"]),
              "PSD_LAYER_DECODE_FAILED")
        image = image.convert("RGBA")
        local = "layers/" + item["id"] + ".png"
        target = output / local
        target.parent.mkdir(exist_ok=True)
        image.save(target)
        item.update({
            "status": "decoded", "file": local,
            "sha256": digest(target.read_bytes()),
            "alphaExtrema": list(image.getchannel("A").getextrema()),
        })


def inspect_package(archive_path, output, expected_sha, source_id, source_sha,
                    limits=Limits(), psd_index=None):
    check(bool(re.fullmatch(r"[0-9a-f]{64}", expected_sha)), "INVALID_ARCHIVE_SHA")
    check(bool(re.fullmatch(r"[0-9a-f]{64}", source_sha)), "INVALID_SOURCE_SHA")
    check(bool(re.fullmatch(r"[a-zA-Z0-9_.:-]{1,160}", source_id)),
          "INVALID_SOURCE_ID")
    archive_path, output = Path(archive_path), Path(output)
    check(archive_path.is_file(), "ARCHIVE_MISSING")
    check(archive_path.stat().st_size <= limits.archive_bytes, "ZIP_BYTE_LIMIT")
    output.mkdir(parents=True, exist_ok=False)
    manifest = {
        "protocol": "layered-media-local-v1", "status": "rejected",
        "approved": False, "source": {
            "assetId": source_id, "sha256": source_sha, "verifiedByServer": False,
        },
        "archive": {"file": "original.zip", "expectedSha256": expected_sha},
        "layers": [], "error": None,
    }
    try:
        # Bounded read also handles a file growing after the stat check.
        with archive_path.open("rb") as stream:
            data = stream.read(limits.archive_bytes + 1)
        check(len(data) <= limits.archive_bytes, "ZIP_BYTE_LIMIT")
        (output / "original.zip").write_bytes(data)
        manifest["archive"].update({"sha256": digest(data), "bytes": len(data)})
        check(digest(data) == expected_sha, "ARCHIVE_SHA_MISMATCH")
        psd_data, count = read_archive(data, limits, psd_index, manifest)
        manifest["archive"]["entryCount"] = count
        (output / "original.psd").write_bytes(psd_data)
        export_psd(psd_data, output, manifest, limits)
        manifest["status"] = "decoded_candidate"
    except Rejected as error:
        manifest["error"] = str(error)
    except Exception as error:
        # Third-party parsing failures must leave a rejected manifest, never success.
        manifest["error"] = "PACKAGE_DECODE_FAILED"
        manifest["errorType"] = type(error).__name__
    finally:
        (output / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=True, indent=2) + "\n",
            encoding="utf-8",
        )
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("output")
    parser.add_argument("--archive-sha256", required=True)
    parser.add_argument("--source-asset-id", required=True)
    parser.add_argument("--source-sha256", required=True)
    parser.add_argument("--psd-index", type=int)
    args = parser.parse_args()
    result = inspect_package(args.archive, args.output, args.archive_sha256,
                             args.source_asset_id, args.source_sha256,
                             psd_index=args.psd_index)
    print(json.dumps({"status": result["status"], "error": result["error"]}))
    return 0 if result["status"] == "decoded_candidate" else 2


if __name__ == "__main__":
    raise SystemExit(main())
