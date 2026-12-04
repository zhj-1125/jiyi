"""从检索出的候选中挑选结果。模型只能返回候选 id，不得改写或新造文句。"""

from __future__ import annotations

import json
import logging
import os
import re
import urllib.error
import urllib.request
from typing import Any

from jiyi.retrieve import Candidate, qualify, qualify_with_peers

logger = logging.getLogger("jiyi.select")

PICK_PROMPT = """你是「寄意」的选句助手。用户会给出心情或想表达的意思，以及一份已经从语料库检索出的候选名单。
你的任务：从这些候选里挑选所有真正贴切的句子，按贴切程度排序。不要只给第一名。

硬性规则：
1. 只能使用名单中出现过的 id，严禁发明、改写、拼接或补全诗句。
2. 不要输出诗句正文，只输出 JSON。
3. 只选真正贴合用户意图的条目。宁可少选，也不要拿弱相关的结果凑数。若候选都不合适，返回空数组。
4. 按贴切程度排序，合适的应尽量都选上，不要用条数上限把贴切的句子丢掉，也不要拿弱相关结果凑数。

用户意图：{query}

候选名单：
{catalog}

请只输出 JSON，格式如下：
{{"picks":[{{"id":"候选id","reason":"一句话说明为何贴合意图"}}]}}
"""


def select(
    query: str,
    candidates: list[Candidate],
    limit: int | None = None,
    retriever=None,
) -> tuple[list[dict[str, Any]], str]:
    """返回 (挑选结果, 使用的策略名)。结果中的 text 等字段一律来自候选条目。"""
    if not candidates:
        return [], "none"
    # 先用相关度门槛筛掉弱匹配，再把所有合格候选都选出，不按条数截断或凑数。
    # 传入 retriever 时，朋友/友人会并入对偶查询的合格结果，保证同一 id 集合。
    qualified = qualify_with_peers(retriever, query, candidates) if retriever is not None else qualify(candidates)
    if not qualified:
        return [], "none"
    llm_picks = _llm_pick(query, qualified, limit)
    if llm_picks is not None:
        return llm_picks, "llm"
    return _score_pick(qualified, limit), "score"


def _score_pick(candidates: list[Candidate], limit: int | None = None) -> list[dict[str, Any]]:
    chosen = candidates if limit is None else candidates[: max(limit, 0)]
    return [_pack(cand, reason=_fallback_reason(cand)) for cand in chosen]


def _fallback_reason(cand: Candidate) -> str:
    if cand.tag >= 0.5 and cand.entry.tags:
        return f"与「{'、'.join(cand.entry.tags[:3])}」相近，适合用来寄托这份心情。"
    if cand.semantic >= cand.lexical:
        return "与你要表达的意思较为接近。"
    return "字词与你的描述相合，出自核对过的原文。"


def _pack(cand: Candidate, reason: str) -> dict[str, Any]:
    entry = cand.entry
    return {
        "id": entry.id,
        "text": entry.text,
        "work": entry.work,
        "author": entry.author,
        "dynasty": entry.dynasty,
        "source": entry.source,
        "explanation": entry.explanation,
        "citation": entry.citation(),
        "tags": list(entry.tags),
        "reason": reason,
        "score": round(float(cand.score), 4),
    }


def _llm_pick(query: str, candidates: list[Candidate], limit: int | None = None) -> list[dict[str, Any]] | None:
    api_key = os.environ.get("JIYI_LLM_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not api_key:
        return None
    base = os.environ.get("JIYI_LLM_BASE_URL") or os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
    model = os.environ.get("JIYI_LLM_MODEL") or os.environ.get("OPENAI_MODEL") or "gpt-4o-mini"
    allowed = {c.entry.id: c for c in candidates}
    catalog = []
    for i, cand in enumerate(candidates, 1):
        e = cand.entry
        tags = "、".join(e.tags) if e.tags else "无"
        catalog.append(
            f"{i}. id={e.id} | {e.text} | {e.author}《{e.work}》 | 标签：{tags} | 释义：{e.explanation}"
        )
    prompt = PICK_PROMPT.format(query=query, catalog="\n".join(catalog))
    payload = {
        "model": model,
        "temperature": 0,
        "messages": [
            {"role": "system", "content": "你只能从给定候选中挑选 id，绝不能编造诗句。只输出 JSON。"},
            {"role": "user", "content": prompt},
        ],
    }
    req = urllib.request.Request(
        url=base.rstrip("/") + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        content = body["choices"][0]["message"]["content"]
    except (urllib.error.URLError, KeyError, TimeoutError, json.JSONDecodeError) as exc:
        logger.warning("模型挑选不可用，改用分数排序：%s", exc)
        return None

    parsed = _extract_json(content)
    if not parsed:
        logger.warning("模型返回无法解析，改用分数排序")
        return None
    picks = parsed.get("picks") if isinstance(parsed, dict) else parsed
    if not isinstance(picks, list):
        return None

    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in picks:
        if not isinstance(item, dict):
            continue
        entry_id = str(item.get("id") or "").strip()
        if entry_id not in allowed or entry_id in seen:
            continue
        seen.add(entry_id)
        reason = str(item.get("reason") or "").strip() or _fallback_reason(allowed[entry_id])
        out.append(_pack(allowed[entry_id], reason=reason))
        if limit is not None and len(out) >= limit:
            break
    return out if out else None


def _extract_json(text: str) -> Any:
    text = (text or "").strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{[\s\S]*\}|\[[\s\S]*\]", text)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
