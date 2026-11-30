import re
from datetime import date
from dataclasses import dataclass

import jieba
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from .core import Problem, settings

STOP_TERMS = frozenset({"的", "了", "是", "和", "与", "在", "我", "什么", "如何", "吗", "请", "怎样", "有哪些"})


def terms(value):
    return [
        part.casefold()
        for word in jieba.cut_for_search(value)
        for part in re.findall(r"[^\W_]+", word)
        if len(part) <= 100
    ]


def query_terms(value):
    tokens = list(dict.fromkeys(terms(value)))
    return [t for t in tokens if t not in STOP_TERMS] or tokens


def excerpt(body, query, tokens, size):
    """Choose a literal window around a match, with offsets in original Unicode code points."""
    if len(body) <= size:
        return 0, body
    choices = [query, *sorted(set(tokens), key=lambda token: (-len(token), token))]
    for choice in choices:
        match = re.search(re.escape(choice), body, flags=re.IGNORECASE)
        if match:
            start = max(0, min(match.start() - size // 3, len(body) - size))
            return start, body[start : start + size]
    return 0, body[:size]


@dataclass
class Block:
    ordinal: int
    page_index: int | None
    body: str


def parse(path, file_type, metadata=None):
    if file_type != "PDF":
        body = path.read_text(encoding="utf-8-sig")
        if metadata is not None:
            # Read explicit, single-line header fields at the start of text documents.
            for line in body.splitlines()[:20]:
                if line.strip() == "---":
                    if metadata:
                        break
                    continue
                if line.startswith("# "):
                    metadata.setdefault("title", line[2:].strip()[:240])
                    continue
                field = re.fullmatch(r"(author|作者|title|标题|date|日期)\s*[:：]\s*(.+)", line, re.I)
                if not field:
                    break
                name, value = field[1].lower(), field[2].strip().strip("\"'")[:240]
                if name in {"日期", "date"}:
                    try:
                        metadata["document_date"] = date.fromisoformat(value)
                    except ValueError:
                        pass
                else:
                    metadata["author" if name in {"author", "作者"} else "title"] = value
        if len(body) > settings.max_chars:
            raise Problem(422, "text_limit", "可提取文字超过单文件上限。")
        parts = [p for p in re.split(r"\n[^\S\n]*\n+", body) if p.strip()]
        if len(parts) > settings.max_blocks:
            raise Problem(422, "block_limit", "段落数超过单文件上限。")
        return [Block(i, None, p) for i, p in enumerate(parts)], "ready", None
    try:
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise Problem(422, "encrypted_pdf", "PDF 已加密，请上传可读取的版本。")
        if metadata is not None and reader.metadata:
            info = reader.metadata
            for key, raw in (("title", info.title), ("author", info.author)):
                if isinstance(raw, str) and raw.strip():
                    metadata[key] = raw.replace("\0", "").strip()[:240]
            try:
                if info.creation_date:
                    metadata["document_date"] = info.creation_date.date()
            except (ValueError, OverflowError, TypeError):
                pass
        if len(reader.pages) > settings.max_pages:
            raise Problem(422, "page_limit", f"PDF 超过 {settings.max_pages} 页。")
        blocks = []
        empty = total = 0
        for index, pdf_page in enumerate(reader.pages):
            try:
                body = (pdf_page.extract_text() or "").replace("\0", "")
            except (PdfReadError, ValueError, KeyError, IndexError):
                body = ""
            total += len(body)
            if total > settings.max_chars:
                raise Problem(422, "text_limit", "可提取文字超过单文件上限。")
            empty += not body.strip()
            blocks.append(Block(index, index, body))
    except (PdfReadError, ValueError, KeyError, IndexError):
        raise Problem(422, "unreadable_pdf", "PDF 文件结构损坏或无法读取。") from None
    if empty == len(blocks):
        return blocks, "needs_ocr", "未提取到文字，可打开原 PDF 查看。"
    if empty:
        return blocks, "partial", f"有 {empty} 页未提取到文字，请在原 PDF 中核对。"
    return blocks, "ready", None


def chunks(body, size=900, overlap=120):
    start = 0
    while start < len(body):
        end = min(start + size, len(body))
        if body[start:end].strip():
            yield start, end
        if end == len(body):
            break
        start = end - overlap
