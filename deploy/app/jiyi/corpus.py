"""语料加载。优先读取文稿放入的正式语料，否则使用示例种子库。"""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

logger = logging.getLogger("jiyi.corpus")

APP_DIR = Path(__file__).resolve().parent.parent
SEED_PATH = APP_DIR / "data" / "seed_corpus.jsonl"

def _resolve_corpus_dir() -> Path:
    env = os.environ.get("JIYI_CORPUS_DIR", "").strip()
    if env:
        return Path(env).expanduser().resolve()
    candidates = [
        APP_DIR.parent / "corpus",
        Path("/workspace/shiwen/corpus"),
    ]
    for path in candidates:
        if (path / "corpus.json").is_file():
            return path.resolve()
    return (APP_DIR.parent / "corpus").resolve()

EXTERNAL_CORPUS_DIR = _resolve_corpus_dir()
# 同目录的词表/校验文件不是条目，加载时忽略。
SKIP_CORPUS_NAMES = frozenset({"tags.json", "validation.json"})

REQUIRED = ("text", "work", "source", "explanation")

FIELD_ALIASES = {
    "text": ("text", "original", "sentence", "quote", "verse", "文句", "正文"),
    "work": ("work", "title", "piece", "篇名", "篇目"),
    "author": ("author", "poet", "writer", "作者"),
    "dynasty": ("dynasty", "era", "朝代"),
    # 出处优先 source_work；citation / source_url 另作文献依据保留，不在这里抢占。
    "source": ("source_work", "source", "出处", "来源"),
    "explanation": ("explanation", "meaning", "annotation", "释义", "解释"),
    "tags": ("tags", "moods", "themes", "labels", "标签", "情感"),
    "id": ("id", "uid", "key"),
}


@dataclass(frozen=True)
class Entry:
    id: str
    text: str
    work: str
    author: str
    source: str
    explanation: str
    dynasty: str = ""
    tags: tuple[str, ...] = ()
    origin: str = "seed"
    citation_ref: str = ""
    source_url: str = ""

    def searchable(self) -> str:
        tags = " ".join(self.tags)
        parts = [self.text, self.work, self.author, self.dynasty, self.explanation, tags]
        return " ".join(p for p in parts if p)

    def citation(self) -> str:
        parts: list[str] = []
        if self.author and self.author != self.work:
            parts.append(self.author)
        if self.work:
            parts.append(self.work)
        if self.dynasty:
            parts.append(self.dynasty)
        head = " · ".join(parts)
        if self.source:
            base = f"{head}（{self.source}）" if head else self.source
        else:
            base = head
        if self.citation_ref and self.citation_ref not in (base or ""):
            return f"{base}；{self.citation_ref}" if base else self.citation_ref
        return base


class Corpus:
    def __init__(self) -> None:
        self.entries: list[Entry] = []
        self.by_id: dict[str, Entry] = {}
        self.using_official = False
        self.sources: list[str] = []
        self._mtime_key: tuple = ()

    def maybe_reload(self) -> bool:
        key = self._scan_mtime()
        if key != self._mtime_key or not self.entries:
            self.load()
            return True
        return False

    def _scan_mtime(self) -> tuple:
        marks: list[tuple] = []
        if SEED_PATH.exists():
            marks.append(("seed", SEED_PATH.stat().st_mtime_ns, SEED_PATH.stat().st_size))
        if EXTERNAL_CORPUS_DIR.is_dir():
            for path in _iter_corpus_files(EXTERNAL_CORPUS_DIR):
                st = path.stat()
                marks.append((str(path), st.st_mtime_ns, st.st_size))
        return tuple(marks)

    def load(self) -> None:
        official = list(_load_official())
        if official:
            entries = official
            using_official = True
            sources = [str(p) for p in _iter_corpus_files(EXTERNAL_CORPUS_DIR)]
        else:
            entries = list(_load_jsonl(SEED_PATH, origin="seed"))
            using_official = False
            sources = [str(SEED_PATH)] if SEED_PATH.exists() else []

        by_id: dict[str, Entry] = {}
        unique: list[Entry] = []
        for entry in entries:
            if entry.id in by_id:
                logger.warning("跳过重复 id：%s", entry.id)
                continue
            by_id[entry.id] = entry
            unique.append(entry)

        self.entries = unique
        self.by_id = by_id
        self.using_official = using_official
        self.sources = sources
        self._mtime_key = self._scan_mtime()
        logger.info(
            "已加载 %s 条语料（%s）",
            len(unique),
            "正式语料" if using_official else "示例种子库",
        )


def _iter_corpus_files(root: Path) -> Iterable[Path]:
    """只枚举条目文件。有 corpus.json 时只读它；始终忽略 tags.json / validation.json。"""
    if not root.is_dir():
        return
    official = root / "corpus.json"
    if official.is_file():
        yield official
        return
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        if path.name.lower() in SKIP_CORPUS_NAMES:
            continue
        if path.suffix.lower() in {".json", ".jsonl"}:
            yield path


def _load_official() -> list[Entry]:
    out: list[Entry] = []
    for path in _iter_corpus_files(EXTERNAL_CORPUS_DIR):
        try:
            if path.suffix.lower() == ".jsonl":
                out.extend(_load_jsonl(path, origin="corpus"))
            else:
                out.extend(_load_json(path, origin="corpus"))
        except Exception:
            logger.exception("读取语料失败：%s", path)
    return out


def _load_jsonl(path: Path, origin: str) -> list[Entry]:
    if not path.exists():
        return []
    entries: list[Entry] = []
    with path.open(encoding="utf-8") as fh:
        for i, line in enumerate(fh, 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            try:
                raw = json.loads(line)
            except json.JSONDecodeError:
                logger.warning("%s 第 %s 行不是合法 JSON，已跳过", path, i)
                continue
            entry = _normalize(raw, origin=origin, fallback_id=f"{path.stem}-{i}")
            if entry:
                entries.append(entry)
    return entries


def _load_json(path: Path, origin: str) -> list[Entry]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        if "items" in raw and isinstance(raw["items"], list):
            raw = raw["items"]
        elif "entries" in raw and isinstance(raw["entries"], list):
            raw = raw["entries"]
        else:
            raw = [raw]
    if not isinstance(raw, list):
        raise ValueError(f"{path} 需要是数组，或带 items/entries 的对象")
    entries: list[Entry] = []
    for i, item in enumerate(raw, 1):
        entry = _normalize(item, origin=origin, fallback_id=f"{path.stem}-{i}")
        if entry:
            entries.append(entry)
    return entries


def _pick(raw: dict[str, Any], field: str) -> Any:
    for key in FIELD_ALIASES[field]:
        if key in raw and raw[key] not in (None, ""):
            return raw[key]
    return None


def _as_tag_list(value: Any) -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, str):
        parts = (
            value.replace("，", ",")
            .replace("；", ",")
            .replace(";", ",")
            .split(",")
        )
        return [part.strip() for part in parts if part.strip()]
    if isinstance(value, (list, tuple)):
        out: list[str] = []
        for item in value:
            out.extend(_as_tag_list(item))
        return out
    text = str(value).strip()
    return [text] if text else []


def _iter_tag_field_values(raw: dict[str, Any], picked: Any):
    """读取全部 tags_* 分面（心情/人物/地点/时令/气象/意象/典故/主题等），
    并兼容旧的 tags_emotion / tags_scene 并集以及 tags 字段。
    新分面尚未晋升时，旧并集仍会被读到，不会漏检。
    """
    for key, value in raw.items():
        if isinstance(key, str) and key.startswith("tags_"):
            yield value
    yield picked


def _collect_tags(raw: dict[str, Any], picked: Any) -> tuple[str, ...]:
    """合并所有 tags_* 分面，并兼容旧的 tags 字段。"""
    seen: set[str] = set()
    tags: list[str] = []
    for value in _iter_tag_field_values(raw, picked):
        for tag in _as_tag_list(value):
            if tag not in seen:
                seen.add(tag)
                tags.append(tag)
    return tuple(tags)


def _normalize(raw: Any, origin: str, fallback_id: str) -> Entry | None:
    if not isinstance(raw, dict):
        logger.warning("语料条目不是对象，已跳过：%r", raw)
        return None
    values: dict[str, Any] = {}
    for field in ("text", "work", "author", "dynasty", "source", "explanation", "tags", "id"):
        values[field] = _pick(raw, field)

    missing = [name for name in REQUIRED if not values.get(name)]
    if missing:
        logger.warning("语料缺少字段 %s，已跳过：%s", missing, raw.get("id") or fallback_id)
        return None

    tags = _collect_tags(raw, values["tags"])
    entry_id = str(values["id"] or fallback_id).strip()
    work = str(values["work"]).strip()
    author = str(values["author"] or "").strip()
    source = str(values["source"]).strip()
    citation_ref = str(raw.get("citation") or "").strip()
    source_url = str(raw.get("source_url") or "").strip()
    if not author:
        # 经典文献常无个人作者：用篇名/书名，再不行用「佚名」，不要丢条目
        book = work or _book_name(source)
        author = book or "佚名"
        logger.info("条目 %s 作者缺失，已用「%s」", entry_id, author)
    return Entry(
        id=entry_id,
        text=str(values["text"]).strip(),
        work=work,
        author=author,
        source=source,
        explanation=str(values["explanation"]).strip(),
        dynasty=str(values["dynasty"] or "").strip(),
        tags=tags,
        origin=origin,
        citation_ref=citation_ref,
        source_url=source_url,
    )


_BOOK_MARKS = re.compile(r"[《》〈〉「」『』]")


def _book_name(source: str) -> str:
    return _BOOK_MARKS.sub("", source or "").strip()
