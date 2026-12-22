import io
import json
import stat
import struct
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

from PIL import Image
from psd_tools import PSDImage
from psd_tools.api.layers import Group, PixelLayer
from psd_tools.constants import BlendMode

from layered_media import Limits, Rejected, digest, inspect_package


def fixture_psd(change=None):
    psd = PSDImage.new("RGBA", (32, 24))
    PixelLayer.frompil(Image.new("RGBA", (32, 24), (20, 30, 40, 255)),
                       psd, name="background")
    image = Image.new("RGBA", (5, 7), (200, 100, 50, 128))
    image.putpixel((0, 0), (0, 0, 0, 0))
    foreground = PixelLayer.frompil(image, psd, name="subject", left=3, top=4)
    foreground.opacity = 191
    foreground.visible = False
    if change:
        change(psd, foreground)
    stream = io.BytesIO()
    psd.save(stream)
    return stream.getvalue()


def zip_bytes(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            for name, data in entries:
                archive.writestr(name, data)
    return stream.getvalue()


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.psd = fixture_psd()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def run_package(self, data, limits=Limits(), expected=None, psd_index=None):
        archive = self.root / "input.zip"
        archive.write_bytes(data)
        output = self.root / "output"
        result = inspect_package(archive, output, expected or digest(data),
                                 "fixture:rgba", "a" * 64, limits, psd_index)
        self.assertEqual(result, json.loads(
            (output / "manifest.json").read_text(encoding="utf-8")))
        self.assertEqual((output / "original.zip").read_bytes(), data)
        return result, output

    def assert_rejected(self, entries, code, limits=Limits()):
        result, output = self.run_package(zip_bytes(entries), limits)
        self.assertEqual(result["status"], "rejected")
        self.assertEqual(result["error"], code)
        self.assertFalse((output / "layers").exists())

    def test_rgba_order_position_and_provenance(self):
        result, output = self.run_package(zip_bytes([("nested/scene.psd", self.psd)]))
        self.assertEqual(result["status"], "decoded_candidate")
        self.assertFalse(result["approved"])
        self.assertFalse(result["source"]["verifiedByServer"])
        self.assertEqual((output / "original.psd").read_bytes(), self.psd)
        self.assertEqual(result["psd"]["sha256"], digest(self.psd))
        self.assertEqual([item["name"] for item in result["layers"]],
                         ["background", "subject"])
        layer = result["layers"][1]
        self.assertEqual((layer["left"], layer["top"]), (3, 4))
        self.assertEqual((layer["width"], layer["height"]), (5, 7))
        self.assertEqual(layer["opacity"], 191)
        self.assertFalse(layer["visible"])
        self.assertIsNone(layer["entityBinding"])
        image_path = output / layer["file"]
        with Image.open(image_path) as image:
            self.assertEqual(image.mode, "RGBA")
            self.assertEqual(image.getpixel((0, 0))[3], 0)
            self.assertEqual(image.getpixel((1, 1)), (200, 100, 50, 128))
        self.assertEqual(layer["sha256"], digest(image_path.read_bytes()))

    def test_reject_traversal(self):
        self.assert_rejected([("../scene.psd", self.psd)], "ZIP_UNSAFE_PATH")

    def test_reject_backslash(self):
        # Windows ZipInfo normalizes backslashes when writing; mutate raw headers.
        data = zip_bytes([("sub/scene.psd", self.psd)])
        data = data.replace(b"sub/scene.psd", b"sub\\scene.psd")
        result, _ = self.run_package(data)
        self.assertEqual(result["error"], "ZIP_UNSAFE_PATH")

    def test_reject_drive_path(self):
        self.assert_rejected([("C:/scene.psd", self.psd)], "ZIP_UNSAFE_PATH")

    def test_reject_absolute(self):
        self.assert_rejected([("/scene.psd", self.psd)], "ZIP_UNSAFE_PATH")

    def test_reject_duplicate(self):
        self.assert_rejected([("scene.psd", self.psd), ("SCENE.PSD", b"x")],
                             "ZIP_DUPLICATE_ENTRY")

    def test_reject_symlink(self):
        info = zipfile.ZipInfo("scene.psd")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.assert_rejected([(info, self.psd)], "ZIP_SPECIAL_FILE")

    def test_reject_two_psds(self):
        self.assert_rejected([("a.psd", self.psd), ("b.psd", self.psd)],
                              "ZIP_PSD_SELECTION_REQUIRED")

    def test_select_second_psd_explicitly(self):
        different = fixture_psd(lambda psd, layer: setattr(layer, "name", "second document"))
        result, output = self.run_package(
            zip_bytes([("first.psd", self.psd), ("second.psd", different)]),
            psd_index=1,
        )
        self.assertEqual(result["status"], "decoded_candidate")
        self.assertEqual(result["selectedDocumentIndex"], 1)
        self.assertEqual(len(result["documents"]), 2)
        self.assertEqual((output / "original.psd").read_bytes(), different)
        self.assertEqual(result["psd"]["sha256"], digest(different))

    def test_invalid_document_index_rejected(self):
        result, _ = self.run_package(
            zip_bytes([("first.psd", self.psd)]), psd_index=1,
        )
        self.assertEqual(result["error"], "ZIP_PSD_SELECTION_INVALID")

    def test_reject_no_psd(self):
        self.assert_rejected([("preview.png", b"preview")], "ZIP_EXPECT_ONE_PSD")

    def test_reject_entry_budget(self):
        self.assert_rejected([("scene.psd", self.psd), ("extra", b"x")],
                             "ZIP_ENTRY_LIMIT", Limits(entries=1))

    def test_reject_expanded_budget(self):
        self.assert_rejected([("scene.psd", self.psd)], "ZIP_EXPANDED_LIMIT",
                             Limits(expanded_bytes=10))

    def test_reject_compression_bomb(self):
        self.assert_rejected([("scene.psd", b"0" * 100000)],
                             "ZIP_RATIO_LIMIT", Limits(ratio=2))

    def test_reject_canvas_budget_before_psd_parse(self):
        header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, bytes(6),
                             4, 5000, 5000, 8, 3)
        self.assert_rejected([("scene.psd", header)], "PSD_CANVAS_LIMIT")

    def test_reject_psb(self):
        data = self.psd[:4] + b"\x00\x02" + self.psd[6:]
        self.assert_rejected([("scene.psd", data)], "PSD_VERSION_UNSUPPORTED")

    def test_reject_layer_pixel_budget(self):
        self.assert_rejected([("scene.psd", self.psd)], "PSD_LAYER_PIXEL_LIMIT",
                             Limits(layer_pixels=32 * 24))

    def test_reject_group_without_silent_drop(self):
        data = fixture_psd(lambda psd, layer: Group.new(psd, name="group"))
        self.assert_rejected([("scene.psd", data)], "PSD_LAYER_KIND_UNSUPPORTED")

    def test_reject_blend_semantics(self):
        def change(psd, layer):
            layer.blend_mode = BlendMode.MULTIPLY
        self.assert_rejected([("scene.psd", fixture_psd(change))],
                             "PSD_LAYER_SEMANTICS_UNSUPPORTED")

    def test_reject_mask_semantics(self):
        def change(psd, layer):
            layer.create_mask(Image.new("L", layer.size, 128))
        self.assert_rejected([("scene.psd", fixture_psd(change))],
                             "PSD_LAYER_SEMANTICS_UNSUPPORTED")

    def test_reject_blend_ranges(self):
        def change(psd, layer):
            layer._record.blending_ranges.composite_ranges = [(1, 65535), (0, 65535)]
        self.assert_rejected([("scene.psd", fixture_psd(change))],
                             "PSD_BLEND_RANGE_UNSUPPORTED")

    def test_reject_flattened_image(self):
        psd = PSDImage.new("RGBA", (32, 24))
        PixelLayer.frompil(Image.new("RGBA", (32, 24), "red"), psd)
        stream = io.BytesIO()
        psd.save(stream)
        self.assert_rejected([("scene.psd", stream.getvalue())], "PSD_LAYER_COUNT")

    def test_reject_wrong_archive_digest_keeps_original(self):
        result, output = self.run_package(zip_bytes([("scene.psd", self.psd)]),
                                          expected="b" * 64)
        self.assertEqual(result["error"], "ARCHIVE_SHA_MISMATCH")
        self.assertFalse((output / "original.psd").exists())

    def test_reject_corrupt_zip_crc(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w", zipfile.ZIP_STORED) as archive:
            archive.writestr("scene.psd", self.psd)
        data = bytearray(stream.getvalue())
        offset = 30 + len("scene.psd")
        data[offset + 50] ^= 1
        result, _ = self.run_package(bytes(data))
        self.assertEqual(result["status"], "rejected")
        self.assertEqual(result["error"], "PACKAGE_DECODE_FAILED")

    def test_reject_archive_size_without_read(self):
        path = self.root / "input.zip"
        path.write_bytes(b"12345")
        with self.assertRaisesRegex(Rejected, "ZIP_BYTE_LIMIT"):
            inspect_package(path, self.root / "output", "a" * 64,
                            "fixture", "b" * 64, Limits(archive_bytes=4))
        self.assertFalse((self.root / "output").exists())

    def test_output_cannot_overwrite_history(self):
        archive = self.root / "input.zip"
        data = zip_bytes([("scene.psd", self.psd)])
        archive.write_bytes(data)
        self.run_package(data)
        with self.assertRaises(FileExistsError):
            inspect_package(archive, self.root / "output", digest(data),
                            "fixture", "a" * 64)

    def test_invalid_source_before_output(self):
        path = self.root / "input.zip"
        path.write_bytes(b"x")
        with self.assertRaisesRegex(Rejected, "INVALID_SOURCE_ID"):
            inspect_package(path, self.root / "output", "a" * 64,
                            "../bad", "b" * 64)
        self.assertFalse((self.root / "output").exists())


if __name__ == "__main__":
    unittest.main()
