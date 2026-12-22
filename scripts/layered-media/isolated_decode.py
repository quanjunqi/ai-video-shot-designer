"""Run the layered-media probe in a bounded, networkless Docker container."""

import argparse
import hashlib
import json
import re
import subprocess
import time
import uuid
from pathlib import Path


MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
DEFAULT_IMAGE = "shotdesigner/layered-parser:space90"


def docker(args, timeout=30):
    return subprocess.run(
        ["docker", *args], capture_output=True, text=True,
        timeout=timeout, check=False,
    )


def run_isolated(archive, output, expected_sha, source_id, source_sha,
                 image=DEFAULT_IMAGE, timeout_seconds=90, psd_index=None):
    if not re.fullmatch(r"[0-9a-f]{64}", expected_sha):
        raise ValueError("INVALID_ARCHIVE_SHA")
    if not re.fullmatch(r"[0-9a-f]{64}", source_sha):
        raise ValueError("INVALID_SOURCE_SHA")
    if not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,160}", source_id):
        raise ValueError("INVALID_SOURCE_ID")
    if not 1 <= timeout_seconds <= 180:
        raise ValueError("INVALID_TIMEOUT")
    if psd_index is not None and not 0 <= psd_index < 4:
        raise ValueError("INVALID_PSD_INDEX")
    archive, output = Path(archive).resolve(strict=True), Path(output).resolve()
    if not archive.is_file() or archive.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValueError("INVALID_ARCHIVE_SIZE")
    with archive.open("rb") as stream:
        data = stream.read(MAX_ARCHIVE_BYTES + 1)
    if len(data) > MAX_ARCHIVE_BYTES or hashlib.sha256(data).hexdigest() != expected_sha:
        raise ValueError("ARCHIVE_SHA_MISMATCH")

    # A new directory prevents replacing prior evidence. Only the results child
    # is writable inside the container; the retained input remains read-only.
    output.mkdir(parents=True, exist_ok=False)
    package = output / "input.zip"
    package.write_bytes(data)
    results = output / "results"
    results.mkdir(mode=0o777)
    results.chmod(0o777)
    name = "layered-parse-" + uuid.uuid4().hex
    report = {
        "protocol": "layered-isolation-v1", "status": "rejected",
        "approved": False, "archiveSha256": expected_sha,
        "source": {"assetId": source_id, "sha256": source_sha,
                   "verifiedByServer": False},
        "containerName": name, "imageId": None, "exitCode": None,
        "timeoutSeconds": timeout_seconds, "error": None,
        "requestedPSDIndex": psd_index,
        "containerRemoved": False,
    }
    args = [
        "run", "--detach", "--name", name, "--pull=never",
        "--network=none", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--user=65532:65532",
        "--memory=1g", "--memory-swap=1g", "--cpus=1", "--pids-limit=32",
        "--ulimit=nofile=64:64", "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
        "--log-driver=local", "--log-opt=max-size=1m", "--log-opt=max-file=1",
        "--log-opt=compress=false",
        "--mount", f"type=bind,source={package},target=/input/package.zip,readonly",
        "--mount", f"type=bind,source={results},target=/output",
        image, "/input/package.zip", "/output/decoded",
        "--archive-sha256", expected_sha, "--source-asset-id", source_id,
        "--source-sha256", source_sha,
    ]
    started = time.monotonic()
    if psd_index is not None:
        args += ["--psd-index", str(psd_index)]
    try:
        created = docker(args)
        if created.returncode != 0:
            raise ValueError("CONTAINER_START_FAILED")
        inspected = docker(["inspect", name])
        if inspected.returncode != 0:
            raise ValueError("CONTAINER_INSPECT_FAILED")
        info = json.loads(inspected.stdout)[0]
        config = info["HostConfig"]
        if (config["NetworkMode"] != "none" or not config["ReadonlyRootfs"]
                or config["Memory"] != 1024 ** 3
                or config["MemorySwap"] != 1024 ** 3
                or config["NanoCpus"] != 10 ** 9 or config["PidsLimit"] != 32
                or info["Config"]["User"] != "65532:65532"):
            raise ValueError("CONTAINER_LIMITS_MISMATCH")
        report["imageId"] = info["Image"]
        report["limits"] = {
            "network": config["NetworkMode"], "readOnlyRoot": True,
            "memoryBytes": config["Memory"], "swapTotalBytes": config["MemorySwap"],
            "nanoCpus": config["NanoCpus"], "pids": config["PidsLimit"],
            "user": info["Config"]["User"],
        }
        remaining = max(0.1, timeout_seconds - (time.monotonic() - started))
        waited = docker(["wait", name], timeout=remaining)
        if waited.returncode != 0:
            raise ValueError("CONTAINER_WAIT_FAILED")
        code = int(waited.stdout.strip())
        report["exitCode"] = code
        manifest_path = results / "decoded" / "manifest.json"
        if code != 0:
            raise ValueError("PARSER_REJECTED" if code == 2 else "PARSER_INTERRUPTED")
        if not manifest_path.is_file() or manifest_path.stat().st_size > 1024 * 1024:
            raise ValueError("MANIFEST_MISSING_OR_OVERSIZED")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if (manifest.get("status") != "decoded_candidate"
                or manifest.get("approved") is not False
                or manifest.get("archive", {}).get("sha256") != expected_sha
                or manifest.get("source", {}).get("assetId") != source_id
                or manifest.get("source", {}).get("sha256") != source_sha
                or (psd_index is not None and manifest.get("selectedDocumentIndex") != psd_index)):
            raise ValueError("MANIFEST_MISMATCH")
        report["status"] = "decoded_candidate"
    except subprocess.TimeoutExpired:
        report["error"] = "PARSER_TIMEOUT"
    except (ValueError, OSError, KeyError, IndexError) as error:
        report["error"] = "ISOLATION_FAILED"
        # Fixed local codes only; never persist Docker stderr or package content.
        if isinstance(error, ValueError) and re.fullmatch(r"[A-Z_]+", str(error)):
            report["error"] = str(error)
    finally:
        try:
            listed = docker(["container", "ls", "--all", "--filter",
                             f"name=^/{name}$", "--format", "{{.ID}}"])
            if listed.returncode == 0 and not listed.stdout.strip():
                report["containerRemoved"] = True
            else:
                removed = docker(["rm", "--force", name])
                report["containerRemoved"] = removed.returncode == 0
        except (subprocess.TimeoutExpired, OSError):
            report["containerRemoved"] = False
        if not report["containerRemoved"]:
            report["status"] = "rejected"
            report["error"] = "CONTAINER_CLEANUP_UNCONFIRMED"
        report["elapsedSeconds"] = round(time.monotonic() - started, 3)
        (output / "isolation.json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf-8",
        )
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("output")
    parser.add_argument("--archive-sha256", required=True)
    parser.add_argument("--source-asset-id", required=True)
    parser.add_argument("--source-sha256", required=True)
    parser.add_argument("--image", default=DEFAULT_IMAGE)
    parser.add_argument("--timeout-seconds", type=int, default=90)
    parser.add_argument("--psd-index", type=int)
    args = parser.parse_args()
    result = run_isolated(
        args.archive, args.output, args.archive_sha256,
        args.source_asset_id, args.source_sha256, args.image, args.timeout_seconds,
        args.psd_index,
    )
    print(json.dumps(result))
    return 0 if result["status"] == "decoded_candidate" else 2


if __name__ == "__main__":
    raise SystemExit(main())
