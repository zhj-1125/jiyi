#!/usr/bin/env python3
"""Build slim corpus, trimmed jieba dict, and gzipped HMM emit for the miniprogram subpackage.

Does not modify official corpus files; only reads them and writes under miniprogram/.
"""
from __future__ import annotations

import gzip
import json
import base64
import re
from pathlib import Path

import jieba
from jieba.finalseg import prob_start, prob_trans, prob_emit

ROOT = Path("/workspace/shiwen")
CORPUS = ROOT / "corpus" / "corpus.json"
RETRIEVE = ROOT / "app" / "jiyi" / "retrieve.py"
DICT_TXT = Path("/workspace/shiwen/app/.venv/lib/python3.13/site-packages/jieba/dict.txt")
OUT = ROOT / "miniprogram" / "packageSearch" / "data"

KEEP = (
    "id", "title", "author", "dynasty", "original", "annotation",
    "source_work", "citation", "tags_emotion", "tags_scene",
)

TEST_QUERIES = [
    "白雪歌", "靜夜思", "静夜思", "兰花", "木兰诗", "木兰花", "江南", "己亥杂诗",
    "亡妻", "想妻子", "失恋", "失恋了", "自信", "很自信",
    "紫菜花开的时候", "油菜花开的时候", "菜花开的时候",
    "你是人间的四月天", "人间的四月天", "四月天", "落花生",
    "秋天的枯藤老树", "枯藤老树昏鸦", "天净沙",
    "感谢母亲", "想鼓励自己坚持下去", "坚持", "爱情里的离愁",
    "春天将尽的感伤", "荷花", "梅花", "菊花", "雪",
    "李商隐落花", "读落花", "想念远方的亲人", "豁达",
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    raw = json.loads(CORPUS.read_text(encoding="utf-8"))
    def slim_item(item):
        row = {k: item[k] for k in KEEP if k in item}
        for key, value in item.items():
            if isinstance(key, str) and key.startswith("tags_"):
                row[key] = value
        return row
    slim = [slim_item(item) for item in raw]
    slim_text = json.dumps(slim, ensure_ascii=False, separators=(",", ":"))
    (OUT / "corpus.slim.json").write_text(slim_text, encoding="utf-8")
    slim_bytes = len(slim_text.encode())
    print(f"corpus.slim.json {slim_bytes} bytes ({slim_bytes/1024:.1f} KB) n={len(slim)}")

    # --- jieba dict ---
    official: dict[str, tuple[int, str]] = {}
    official_total = 0
    for line in DICT_TXT.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if len(parts) >= 2:
            w, freq = parts[0], int(parts[1])
            pos = parts[2] if len(parts) > 2 else "n"
            official[w] = (freq, pos)
            official_total += freq
    print("official dict", len(official), "total", official_total)

    blob_parts: list[str] = []
    for e in raw:
        blob_parts.extend([
            e.get("title") or "",
            e.get("author") or "",
            e.get("original") or "",
            e.get("annotation") or "",
            e.get("dynasty") or "",
            e.get("source_work") or "",
            e.get("citation") or "",
        ])
        for key, value in e.items():
            if isinstance(key, str) and key.startswith("tags_") and value:
                blob_parts.extend(value)
    blob = "\n".join(blob_parts)
    src = RETRIEVE.read_text(encoding="utf-8")
    # quoted Chinese strings in retrieve.py
    extra = set(re.findall(r"[\u4e00-\u9fff]{2,}", src))
    extra.update(TEST_QUERIES)
    # also include simplified/traditional variants appearing in queries
    extra.update(["静夜思", "靜夜思", "失恋", "自信", "紫菜花", "油菜花", "菜花"])

    used: dict[str, tuple[int, str]] = {}
    for w, info in official.items():
        if w in blob or w in extra or any(w in q for q in extra):
            used[w] = info
    # ensure extra words present even if not in official (give modest freq)
    for w in extra:
        if w not in used and all("\u4e00" <= ch <= "\u9fff" for ch in w):
            if w in official:
                used[w] = official[w]
            # skip OOV extras; HMM can handle
    lines = [f"{w} {freq} {pos}" for w, (freq, pos) in used.items()]
    dict_text = "\n".join(lines) + "\n"
    (OUT / "jieba-dict.txt").write_text(dict_text, encoding="utf-8")
    print(f"jieba-dict.txt {len(dict_text.encode())} bytes words={len(used)}")
    escaped = dict_text.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n')
    js_dict = 'module.exports = "' + escaped + '";\n'
    (OUT / 'jieba-dict.js').write_text(js_dict, encoding='utf-8')
    print(f"jieba-dict.js {len(js_dict.encode())} bytes")

    meta = {
        "official_total": official_total,
        "word_count": len(used),
        "entry_count": len(slim),
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    # --- HMM ---
    start = prob_start.P
    trans = prob_trans.P
    emit = {st: dict(d) for st, d in prob_emit.P.items()}
    hmm = {"start": start, "trans": trans, "emit": emit}
    hmm_json = json.dumps(hmm, ensure_ascii=False, separators=(",", ":")).encode()
    gz = gzip.compress(hmm_json, compresslevel=9)
    (OUT / "hmm-emit.json.gz").write_bytes(gz)
    b64 = base64.b64encode(gz).decode("ascii")
    js = "// gzip+base64 of jieba HMM start/trans/emit (full tables)\nmodule.exports = \"" + b64 + "\";\n"
    (OUT / "hmm-emit.b64.js").write_text(js, encoding="utf-8")
    print(f"hmm gzip {len(gz)} b64-js {len(js.encode())}")

    # dump retrieve constants used by JS (zh map + a few bits) via import
    import sys
    sys.path.insert(0, str(ROOT / "app"))
    from jiyi import retrieve as R

    def ser_family(fam):
        return {
            "name": fam.name,
            "query_terms": list(fam.query_terms),
            "exact_tags": list(fam.exact_tags),
            "parent_tags": list(fam.parent_tags),
            "cues": list(fam.cues),
            "exclusions": list(fam.exclusions),
            "lexical": list(fam.lexical),
            "bare_chars": list(fam.bare_chars),
            "parent": fam.parent,
            "scenic_words": list(fam.scenic_words),
        }

    def ser_set(v):
        if isinstance(v, (set, frozenset)):
            return list(v)
        return v

    theme_clusters = {k: list(v) for k, v in R.THEME_CLUSTERS.items()}
    const = {
        "INTENT_SYNONYMS": {k: list(v) for k, v in R.INTENT_SYNONYMS.items()},
        "SYNONYM_GROUPS": [
            {"name": g.name, "terms": list(g.terms), "tags": list(g.tags), "source": g.source, "apply": g.apply}
            for g in R.SYNONYM_GROUPS
        ],
        "QUERY_KINSHIP": {k: list(v) for k, v in R._QUERY_KINSHIP.items()},
        "ITEM_KINSHIP": {k: list(v) for k, v in R._ITEM_KINSHIP.items()},
        "KINSHIP_EXCLUSIONS": list(R._KINSHIP_EXCLUSIONS),
        "TITLE_KINSHIP": [list(x) for x in R._TITLE_KINSHIP],
        "KINSHIP_LEXICAL": {k: list(v) for k, v in R._KINSHIP_LEXICAL.items()},
        "GENERIC_EMOTION_TAGS": list(R.GENERIC_EMOTION_TAGS),
        "THEME_CLUSTERS": theme_clusters,
        "THEME_TEXT_CUES": {k: list(v) for k, v in R.THEME_TEXT_CUES.items()},
        "FAMOUS_THEME_BASE": R.FAMOUS_THEME_BASE,
        "FAMOUS_THEME_SPAN": R.FAMOUS_THEME_SPAN,
        "THEME_CONFLICT_WEIGHT": R.THEME_CONFLICT_WEIGHT,
        "GENERIC_TAG_WEIGHT": R.GENERIC_TAG_WEIGHT,
        "IMAGE_FAMILIES": [ser_family(f) for f in R._IMAGE_FAMILIES],
        "IMAGE_EXACT_BONUS": R.IMAGE_EXACT_BONUS,
        "IMAGE_TAG_ONLY_WEIGHT": R.IMAGE_TAG_ONLY_WEIGHT,
        "IMAGE_PARENT_WEIGHT": R.IMAGE_PARENT_WEIGHT,
        "IMAGE_NONE_WEIGHT": R.IMAGE_NONE_WEIGHT,
        "IMAGE_PARENT_TAG_WEIGHT": R.IMAGE_PARENT_TAG_WEIGHT,
        "FOIL_TEMPLATES": list(R._FOIL_TEMPLATES),
        "PERSON_TITLE_SUFFIXES": list(R._PERSON_TITLE_SUFFIXES),
        "QUERY_SYNONYM_REWRITE": [list(x) for x in R._QUERY_SYNONYM_REWRITE],
        "TITLE_CONTINUATIONS": list(R._TITLE_CONTINUATIONS),
        "FUNC_CHARS": "".join(sorted(R._FUNC_CHARS)),
        "STOPWORDS": list(R._STOPWORDS),
        "PUNCT": "".join(sorted(R._PUNCT)),
        "ZH_TRAD": R._ZH_TRAD,
        "ZH_SIMP": R._ZH_SIMP,
        "ABSOLUTE_FLOOR": R.ABSOLUTE_FLOOR,
        "LOW_TOP": R.LOW_TOP,
        "LOW_TOP_RATIO": R.LOW_TOP_RATIO,
        "MID_TOP": R.MID_TOP,
        "MID_RELATIVE_FLOOR": R.MID_RELATIVE_FLOOR,
        "STRONG_RELATIVE_FLOOR": R.STRONG_RELATIVE_FLOOR,
        "GAP_RATIO": R.GAP_RATIO,
        "SOFT_MAX": R.SOFT_MAX,
        "CLOSE_TO_TOP": R.CLOSE_TO_TOP,
        "KEEP_UNIGRAMS": list(R._KEEP_UNIGRAMS),
        "NEGATION_PREFIXES": list(R._NEGATION_PREFIXES),
        "RECALL_WORDS": list(R._RECALL_WORDS),
        "RECALL_HUAI_GU_CUES": list(R._RECALL_HUAI_GU_CUES),
        "SCENIC_BEAUTY_TAGS": list(R._SCENIC_BEAUTY_TAGS),
        "SCENIC_NON_BEAUTY_TAGS": list(R._SCENIC_NON_BEAUTY_TAGS),
        "INTENT_TAG_BUNDLES": [list(b) for b in R._INTENT_TAG_BUNDLES],
        "AUTHOR_ALIAS_PAIRS": [list(x) for x in R._AUTHOR_ALIAS_PAIRS],
        "AUTHOR_WITH_PERSON_WORKS": list(R._AUTHOR_WITH_PERSON_WORKS),
        "SYNONYM_TO_CANONICAL": R._SYNONYM_TO_CANONICAL,
        "SPECIFIC_SYNONYMS": list(R._SPECIFIC_SYNONYMS),
        "SPECIFIC_EXCLUSIONS": {k: list(v) for k, v in R._SPECIFIC_EXCLUSIONS.items()},
        "SOCIAL_THEME_SYNONYM_PAIRS": [list(x) for x in R._SOCIAL_THEME_SYNONYM_PAIRS],
    }
    const_json = json.dumps(const, ensure_ascii=False, separators=(",", ":"))
    # write as js module to avoid huge JSON require issues; still fine as json
    (OUT / "retrieve-const.json").write_text(const_json, encoding="utf-8")
    print(f"retrieve-const.json {len(const_json.encode())} bytes")


if __name__ == "__main__":
    main()
