"""Small utilities for atomic, local pipeline outputs."""

import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


def sha256_file(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def atomic_write(path, write):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", suffix=".part", delete=False) as staging:
        staged = Path(staging.name)
    try:
        write(staged)
        os.replace(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def write_json(path, document):
    def save(staged):
        staged.write_text(json.dumps(document, indent=2, sort_keys=True, allow_nan=False) + "\n",
                          encoding="utf-8")
    atomic_write(path, save)


def write_table(path, table):
    atomic_write(path, lambda staged: table.to_parquet(staged, index=False, compression="zstd"))
