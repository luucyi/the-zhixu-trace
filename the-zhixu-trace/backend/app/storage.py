import codecs
import hashlib
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import UUID

from .core import Problem, many, settings

media_types = {"PDF": "application/pdf", "MD": "text/markdown", "TXT": "text/plain"}


def directory(name):
    path = settings.storage / name
    path.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def staged_upload(upload):
    filename = (upload.filename or "").replace("\\", "/").split("/")[-1]
    file_type = Path(filename).suffix[1:].upper()
    if file_type not in media_types or len(filename) > 240 or any(ord(ch) < 32 for ch in filename):
        raise Problem(415, "file_type", "请选择文件名有效的 PDF、TXT 或 Markdown 文件。")
    total = 0
    hasher = hashlib.sha256()
    decoder = codecs.getincrementaldecoder("utf-8-sig")("strict")
    has_text = False
    with NamedTemporaryFile(dir=directory("incoming"), prefix="trace-", delete=False) as out:
        path = Path(out.name)
        try:
            while part := upload.file.read(128 * 1024):
                if total == 0 and file_type == "PDF" and not part.startswith(b"%PDF-"):
                    raise Problem(415, "invalid_pdf", "内容与 PDF 文件格式不符。")
                total += len(part)
                if total > settings.upload_mb * 1024 * 1024:
                    raise Problem(413, "file_too_large", f"单个文件最大为 {settings.upload_mb} MB。")
                if file_type != "PDF":
                    value = decoder.decode(part)
                    if "\0" in value:
                        raise Problem(415, "binary_text", "文本文件中含有二进制内容。")
                    has_text = has_text or bool(value.strip())
                hasher.update(part)
                out.write(part)
            if file_type != "PDF":
                decoder.decode(b"", final=True)
            if not total or (file_type != "PDF" and not has_text):
                raise Problem(422, "empty_file", "文件没有可解析的内容。")
            out.flush()
            yield path, dict(filename=filename, file_type=file_type, size=total, sha256=hasher.hexdigest())
        except UnicodeDecodeError:
            raise Problem(415, "text_encoding", "请使用 UTF-8 编码的文本文件。") from None
        finally:
            path.unlink(missing_ok=True)


def reconcile_files(db):
    """Clean only old service-owned artifacts left by interrupted filesystem/SQL writes."""
    cutoff = time.time() - 86400
    for path in directory("incoming").glob("trace-*"):
        if path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink(missing_ok=True)
    for folder, query in [
        ("files", "SELECT storage_key AS key FROM document_versions"),
        ("exports", "SELECT id AS key FROM exports WHERE ready"),
    ]:
        # Snapshot candidates before reading committed keys. New files have a full grace day.
        candidates = [p for p in directory(folder).iterdir() if p.is_file() and p.stat().st_mtime < cutoff]
        if not candidates:
            continue
        retained = {row["key"] for row in many(db, query)}
        for path in candidates:
            try:
                generated = str(UUID(path.name)) == path.name
            except ValueError:
                continue
            if generated and path.name not in retained:
                path.unlink(missing_ok=True)
