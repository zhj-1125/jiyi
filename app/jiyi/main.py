"""寄意检索服务与网页原型。"""

from __future__ import annotations

import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from jiyi.corpus import Corpus
from jiyi.excerpt import display_text, is_modern_long_prose
from jiyi.retrieve import Retriever, resolve_pure_author
from jiyi.select import select

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

APP_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = APP_DIR / "static"

corpus = Corpus()
retriever = Retriever(corpus)

app = FastAPI(title="寄意", version="0.1.0", description="从已核对的古典诗文语料中检索句子，并返回释义与出处。")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


class SearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=200, description="心情或想表达的意思")
    limit: int | None = Field(None, ge=1, le=500, description="可选安全上限；默认按相关度门槛返回全部贴切结果")
    exclude_ids: list[str] = Field(default_factory=list, description="兼容字段；正式页面一次列全结果，不再用来分页藏句")


@app.on_event("startup")
def _startup() -> None:
    corpus.load()


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
def health():
    corpus.maybe_reload()
    return {"ok": True, "entries": len(corpus.entries), "using_official": corpus.using_official}


@app.get("/api/meta")
def meta():
    corpus.maybe_reload()
    return {
        "entries": len(corpus.entries),
        "using_official": corpus.using_official,
        "sources": corpus.sources,
        "message": (
            "已接入正式语料。"
            if corpus.using_official
            else "正式语料尚未就绪，当前使用已核对的示例种子库，便于联调与演示。"
        ),
    }


@app.post("/api/search")
def search(req: SearchRequest):
    query = req.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="请输入心情或想表达的意思")
    corpus.maybe_reload()
    if not corpus.entries:
        raise HTTPException(status_code=503, detail="语料库为空，暂无法检索")
    # 在语料规模内尽量多取候选，再按相关度门槛挑选，不按条数截断。
    pool = retriever.search(query, limit=max(len(corpus.entries), 40))
    results, strategy = select(query, pool, limit=req.limit, retriever=retriever)
    # exclude_ids 仅作兼容：不会把本该一次给出的贴切句子留给下一组。
    excluded = [i for i in (req.exclude_ids or []) if i]
    if excluded:
        skip = set(excluded)
        results = [item for item in results if item["id"] not in skip]
    # 纯作者检索（只输入作者本名或别称）没有具体意思可对，近代长文改给开头的一小段。
    retriever._rebuild_if_needed()
    pure_author = resolve_pure_author(query, retriever._author_names) is not None
    # 双保险：只返回语料里真实存在的条目。一般条目文本须与库中全文完全一致；
    # 近代长文（民国、体裁为文）只展示原文中连续的相关句子，须是该条原文的连续子串。
    safe = []
    for item in results:
        entry = corpus.by_id.get(item["id"])
        if not entry or item.get("text") != entry.text:
            continue
        if is_modern_long_prose(entry):
            shown = display_text(entry, query, pure_author)
            if not shown or shown not in entry.text:
                shown = entry.text
            item["text"] = shown
        else:
            item["text"] = entry.text
        item["work"] = entry.work
        item["author"] = entry.author
        item["dynasty"] = entry.dynasty
        item["source"] = entry.source
        item["explanation"] = entry.explanation
        item["citation"] = entry.citation()
        item["citation_ref"] = entry.citation_ref
        item["source_url"] = entry.source_url
        item["tags"] = list(entry.tags)
        safe.append(item)
    return {
        "query": query,
        "strategy": strategy,
        "using_official": corpus.using_official,
        "candidate_count": len(pool),
        "results": safe,
    }
