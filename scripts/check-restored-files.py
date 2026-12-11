"""Compare retained database references with files on an offline restored volume."""

import argparse
import csv
import hashlib
import json
import re
import stat
import sys
from collections import Counter
from pathlib import Path


FIELDS = ["kind", "storage_key", "size_bytes", "sha256"]
AREAS = {"document": "documents", "export": "exports"}
SEGMENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
SHA256 = re.compile(r"[a-f0-9]{64}")
SIZE = re.compile(r"[0-9]{1,19}")
FAILURES = (
    "invalid_metadata", "missing", "unsafe_path", "unreadable", "size_mismatch", "checksum_mismatch",
)
CHUNK_SIZE = 1024 * 1024


def check_file(root, row):
    if None in row or any(value is None for value in row.values()):
        return "invalid_metadata"

    kind, key, size, checksum = (row[field] for field in FIELDS)
    if kind == "legacy_document" and not any((key, size, checksum)):
        return "legacy_locators"

    parts = key.split("/")
    if (
        kind not in AREAS
        or len(parts) < 2
        or parts[0] != AREAS[kind]
        or len(key) > 300
        or any(not SEGMENT.fullmatch(part) or part.endswith(".tmp") for part in parts)
        or (kind == "document" and (not SIZE.fullmatch(size) or not SHA256.fullmatch(checksum)))
        or (kind == "export" and (size or checksum))
    ):
        return "invalid_metadata"

    try:
        path = root
        for part in parts[:-1]:
            path = path / part
            if not stat.S_ISDIR(path.lstat().st_mode):
                return "unsafe_path"
        path = path / parts[-1]
        metadata = path.lstat()
        if not stat.S_ISREG(metadata.st_mode):
            return "unsafe_path"
        with path.open("rb") as source:
            blocks = iter(lambda: source.read(CHUNK_SIZE), b"")
            if kind == "export":
                if not metadata.st_size:
                    return "size_mismatch"
                for _ in blocks:
                    pass
                return "exports_present"
            if metadata.st_size != int(size):
                return "size_mismatch"
            digest = hashlib.sha256()
            for block in blocks:
                digest.update(block)
            return "documents_verified" if digest.hexdigest() == checksum else "checksum_mismatch"
    except FileNotFoundError:
        return "missing"
    except OSError:
        return "unreadable"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("restored_root", type=Path, help="private restored storage directory")
    root = parser.parse_args().restored_root
    try:
        if not stat.S_ISDIR(root.lstat().st_mode):
            sys.exit("The restored storage root must be a directory served directly, without a symbolic link.")
    except OSError:
        sys.exit("The restored storage root could not be opened.")

    counts = Counter(dict.fromkeys(("documents_verified", "exports_present", "legacy_locators", *FAILURES), 0))
    records = csv.DictReader(sys.stdin, strict=True)
    try:
        if records.fieldnames != FIELDS:
            sys.exit("Expected CSV from list-restored-files.sql.")
        for row in records:
            counts[check_file(root, row)] += 1
    except (csv.Error, UnicodeError):
        sys.exit("The restored file list is invalid CSV.")

    print(json.dumps(counts, sort_keys=True))
    return int(any(counts[reason] for reason in FAILURES))


if __name__ == "__main__":
    sys.exit(main())
