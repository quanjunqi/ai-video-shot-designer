import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import isolated_decode as subject


class IsolationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.archive = self.root / "fixture.zip"
        self.archive.write_bytes(b"PK\x03\x04fixture")
        self.sha = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        self.source_sha = "a" * 64
        self.calls = []

    def fake_docker(self, args, timeout=30):
        self.calls.append(args)
        if args[0] == "inspect":
            return subprocess.CompletedProcess(args, 0, json.dumps([{
                "Image": "sha256:fixture", "Config": {"User": "65532:65532"},
                "HostConfig": {"NetworkMode": "none", "ReadonlyRootfs": True,
                               "Memory": 1024 ** 3, "MemorySwap": 1024 ** 3,
                               "NanoCpus": 10 ** 9, "PidsLimit": 32},
            }]), "")
        if args[0] == "container":
            return subprocess.CompletedProcess(args, 0, "fixture-id", "")
        if args[0] == "wait":
            raise subprocess.TimeoutExpired(args, timeout)
        return subprocess.CompletedProcess(args, 0, "", "")

    def run_probe(self, **kwargs):
        return subject.run_isolated(
            self.archive, self.root / "output", kwargs.pop("sha", self.sha),
            "fixture-source", self.source_sha, **kwargs,
        )

    def test_hash_mismatch_stops_before_container_or_output(self):
        with patch.object(subject, "docker") as docker:
            with self.assertRaisesRegex(ValueError, "ARCHIVE_SHA_MISMATCH"):
                self.run_probe(sha="b" * 64)
        docker.assert_not_called()
        self.assertFalse((self.root / "output").exists())

    def test_timeout_removes_container_and_preserves_rejected_evidence(self):
        with patch.object(subject, "docker", side_effect=self.fake_docker):
            report = self.run_probe()
        self.assertEqual(report["status"], "rejected")
        self.assertEqual(report["error"], "PARSER_TIMEOUT")
        self.assertTrue(report["containerRemoved"])
        self.assertFalse(report["approved"])
        self.assertEqual(self.calls[-1][:2], ["rm", "--force"])
        self.assertEqual((self.root / "output" / "input.zip").read_bytes(),
                         self.archive.read_bytes())
        self.assertEqual(json.loads((self.root / "output" / "isolation.json")
                                    .read_text())["error"], "PARSER_TIMEOUT")

    def test_start_failure_with_no_container_keeps_original_error(self):
        def failed(args, timeout=30):
            return subprocess.CompletedProcess(
                args, 1 if args[0] == "run" else 0, "", "")
        with patch.object(subject, "docker", side_effect=failed):
            report = self.run_probe()
        self.assertEqual(report["error"], "CONTAINER_START_FAILED")
        self.assertTrue(report["containerRemoved"])

    def test_cleanup_failure_cannot_deliver_candidate(self):
        def fail_cleanup(args, timeout=30):
            if args[0] == "rm":
                return subprocess.CompletedProcess(args, 1, "", "")
            return self.fake_docker(args, timeout)
        with patch.object(subject, "docker", side_effect=fail_cleanup):
            report = self.run_probe()
        self.assertEqual(report["error"], "CONTAINER_CLEANUP_UNCONFIRMED")
        self.assertEqual(report["status"], "rejected")

    def test_existing_output_cannot_be_overwritten(self):
        (self.root / "output").mkdir()
        with patch.object(subject, "docker") as docker:
            with self.assertRaises(FileExistsError):
                self.run_probe()
        docker.assert_not_called()


if __name__ == "__main__":
    unittest.main()
