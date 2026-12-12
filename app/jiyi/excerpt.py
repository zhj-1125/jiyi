"""近代长文结果的展示摘句。

只改「民国时期、体裁为文」的长文在结果里展示的 text：按当前检索（查询词、同义说法、
映射到的规范标签及其在近代白话里的常见说法）挑出原文中连续的一句或相邻几句完整句子；
纯作者检索时取开头的一小段。摘句一律停在完整句子处，引号成对。不参与检索、打分和挑选。
"""

from __future__ import annotations

import re

from jiyi.corpus import Entry
from jiyi import retrieve as R

MODERN_PROSE_DYNASTY = "民国"
MODERN_PROSE_MIN_LEN = 300  # 最短的一篇是《立论》342 字
# 相关摘句：目标一小段，最多约 160 字；纯作者：开头一小段，最多约 120 字。
EXCERPT_TARGET_LEN = 90
EXCERPT_MAX_LEN = 160
OPENING_TARGET_LEN = 70
OPENING_MAX_LEN = 120
OPENING_HARD_MAX = 200  # 为闭合引号可以放宽到这里
MAX_WINDOW_SENTENCES = 4
SHORT_LEN = 18

# 证据权重：查询原词 > 同义说法 > 标签在正文里的说法 > 标签的语义线索
W_QUERY = 1.3
W_SYNONYM = 1.1
W_TAG_WORD = 1.0
W_CUE = 0.8
# 单字线索（如「杀」「血」）只作弱证据
CUE_UNIGRAM_FACTOR = 0.6

_END_CHARS = set("。！？!?")
_CLOSE_CHARS = set("”’」』）)\"'")
_OPEN_QUOTES = {"‘": "’", "“": "”", "「": "」", "『": "』"}
_OPEN_BRACKETS = {"（": "）", "(": ")", "【": "】"}


def is_modern_long_prose(entry: Entry) -> bool:
    """民国时期、体裁为「文」、明显长于一般诗词的篇目。

    正式语料里体裁为「文」的条目 id 一律以 prose- 开头，小程序精简语料不带 genre 字段，
    因此用 id 前缀 + 朝代 + 长度判断，两端一致。
    """
    if (entry.dynasty or "").strip() != MODERN_PROSE_DYNASTY:
        return False
    if not str(entry.id or "").startswith("prose-"):
        return False
    return len(entry.text or "") >= MODERN_PROSE_MIN_LEN


# ---------------------------------------------------------------------------
# 引号：记录原文每个位置之前是否处在引语中。
# 鲁迅等用 ‘ ’ 作外层引号，跨段的长引语每段开头再加一个 ‘，并不另起一层；
# 英文撇号（Reclam’s）不算引号。
# ---------------------------------------------------------------------------

_ASCII_LETTER = re.compile(r"[A-Za-z]")


def _is_apostrophe(text: str, i: int) -> bool:
    if text[i] != "’" or i == 0:
        return False
    return bool(_ASCII_LETTER.match(text[i - 1]))


def _at_paragraph_start(text: str, i: int) -> bool:
    j = i - 1
    while j >= 0 and text[j] in " \t\u3000":
        j -= 1
    return j < 0 or text[j] == "\n"


def quote_states(text: str) -> tuple[list[int], list[int]]:
    """返回每个位置「之前」与「之后」的未闭合引号层数。"""
    n = len(text)
    before = [0] * (n + 1)
    after = [0] * (n + 1)
    stack: list[str] = []
    for i in range(n):
        before[i] = len(stack)
        ch = text[i]
        if ch in _OPEN_QUOTES:
            if ch == "‘" and stack and stack[-1] == "’" and _at_paragraph_start(text, i):
                pass  # 跨段引语的续段标记
            else:
                stack.append(_OPEN_QUOTES[ch])
        elif ch in ("”", "’", "」", "』"):
            if not _is_apostrophe(text, i) and ch in stack:
                # 关掉最近的同种引号
                k = len(stack) - 1
                while k >= 0 and stack[k] != ch:
                    k -= 1
                if k >= 0:
                    del stack[k:]
        after[i] = len(stack)
    before[n] = len(stack)
    after[n] = len(stack)
    return before, after


def _quotes_paired(text: str, before: list[int], after: list[int], start: int, end: int) -> bool:
    """摘句 [start, end) 的引号是否成对：不从引语中间开始，也不在引语中间结束。"""
    base = before[start]
    if after[end - 1] != base:
        return False
    for i in range(start, end):
        if before[i] < base or after[i] < base:
            return False
    return True


def split_sentences(text: str) -> list[tuple[int, int]]:
    """把原文切成句子，返回 [start, end) 区间。句末标点及其后的收尾引号/括号归入该句。

    换行（段落）也结束一句。省略号「……」只有在段落末尾或后面紧跟收尾引号时才算句末，
    「我……」这类句中停顿不切开。
    """
    spans: list[tuple[int, int]] = []
    n = len(text)
    start = 0
    i = 0
    stack: list[str] = []
    while i < n:
        ch = text[i]
        if ch == "\n":
            j = i
            while j < n and text[j] in "\n \t\u3000":
                j += 1
            if text[start:i].strip():
                spans.append((start, i))
            start = j
            i = j
            stack = []
            continue
        if ch in _OPEN_QUOTES:
            stack.append(_OPEN_QUOTES[ch])
            i += 1
            continue
        if ch in _OPEN_BRACKETS:
            stack.append(_OPEN_BRACKETS[ch])
            i += 1
            continue
        if stack and ch == stack[-1]:
            stack.pop()
            i += 1
            continue
        in_bracket = bool(stack) and stack[-1] in _OPEN_BRACKETS.values()
        if in_bracket:
            i += 1
            continue
        boundary = False
        if ch in _END_CHARS:
            boundary = True
        elif ch == "…":
            k = i
            while k < n and text[k] == "…":
                k += 1
            m = k
            while m < n and text[m] in _CLOSE_CHARS:
                m += 1
            if m >= n or text[m] == "\n" or m > k:
                boundary = True
            if not boundary:
                i = k
                continue
        if boundary:
            j = i + 1
            while j < n and (text[j] in _END_CHARS or text[j] == "…"):
                j += 1
            while j < n and text[j] in _CLOSE_CHARS:
                j += 1
            for q in text[i + 1 : j]:
                if stack and q == stack[-1]:
                    stack.pop()
            spans.append((start, j))
            start = j
            i = j
            continue
        i += 1
    if start < n and text[start:].strip():
        spans.append((start, n))
    return spans


def _is_bracketed_note(s: str) -> bool:
    t = s.strip()
    return len(t) >= 2 and t[0] in _OPEN_BRACKETS and t[-1] in _OPEN_BRACKETS.values()


def _content_len(s: str) -> int:
    return len(re.sub(r"\s+", "", s))


_SECTION_MARK = re.compile(r"^[一二三四五六七八九十]+$|^[（(].*[）)]$")
_TERMINAL = set("。！？!?…")


def _ends_complete(text: str, a: int, b: int) -> bool:
    """这一句是否以句末标点收束（可带收尾引号/括号）。"""
    t = text[a:b].rstrip()
    while t and t[-1] in _CLOSE_CHARS:
        t = t[:-1].rstrip()
    if not t:
        return False
    if t[-1] in _TERMINAL:
        return True
    # 以「：」「——」引出下文的句子不算独立完整句，交给引出处理
    return False


_INTERJECTION = re.compile(r"^[\u4e00-\u9fff]{1,2}[！!]$")


def _sentence_units(text: str) -> list[tuple[int, int]]:
    """句子区间；括号说明并入前一句不作独立摘句。

    「阿！」这类单独的短感叹句并入同段紧接的下一句，合起来才是完整的一句
    （「阿！这不是我二十年来时时记得的故乡？」）。
    """
    spans = split_sentences(text)
    kept: list[tuple[int, int]] = []
    for a, b in spans:
        if _is_bracketed_note(text[a:b]) and kept:
            continue
        kept.append((a, b))
    out: list[tuple[int, int]] = []
    k = 0
    while k < len(kept):
        a, b = kept[k]
        if (
            k + 1 < len(kept)
            and _INTERJECTION.match(text[a:b].strip())
            and "\n" not in text[b : kept[k + 1][0]]
        ):
            out.append((a, kept[k + 1][1]))
            k += 2
            continue
        out.append((a, b))
        k += 1
    return out


# ---------------------------------------------------------------------------
# 开头一小段
# ---------------------------------------------------------------------------


def opening_excerpt(text: str) -> str:
    """纯作者检索或确实没有相关句子时：从开头取连续的完整句子，凑成一小段。

    停在完整句子处；引号必须成对。若引语在长度上限内闭合不了，就退回到引语开始之前的完整句子。
    """
    units = _sentence_units(text)
    if not units:
        return text
    before, after = quote_states(text)
    idx = 0
    while idx < len(units) - 1 and _SECTION_MARK.match(text[units[idx][0] : units[idx][1]].strip()):
        idx += 1
    first = idx
    start = units[first][0]
    candidates: list[tuple[int, int]] = []  # (end, content_len)
    total = 0
    k = first
    while k < len(units):
        a, b = units[k]
        piece = _content_len(text[a:b])
        if k > first and total + piece > OPENING_HARD_MAX:
            break
        total += piece
        if _ends_complete(text, a, b) or k == len(units) - 1:
            candidates.append((b, total))
        k += 1
        if total >= OPENING_HARD_MAX:
            break

    def ok(end: int) -> bool:
        return _quotes_paired(text, before, after, start, end)

    # 先在常规长度内找：达到目标长度且成对
    for end, clen in candidates:
        if clen > OPENING_MAX_LEN:
            break
        if clen >= OPENING_TARGET_LEN and ok(end):
            return text[start:end].strip()
    # 常规长度内任何一个成对的、尽量长的
    within = [(end, clen) for end, clen in candidates if clen <= OPENING_MAX_LEN and ok(end)]
    if within:
        # 若目标长度处落在未闭合引语里，看看稍后引语闭合处是否仍不算太长
        last_end, last_len = within[-1]
        for end, clen in candidates:
            if clen > OPENING_MAX_LEN and clen <= OPENING_HARD_MAX and ok(end):
                if _inside_quote_at(before, after, last_end):
                    return text[start:end].strip()
                break
        return text[start:last_end].strip()
    for end, clen in candidates:
        if ok(end):
            return text[start:end].strip()
    return text[start : units[first][1]].strip()


def _inside_quote_at(before: list[int], after: list[int], pos: int) -> bool:
    return before[pos] > 0


# ---------------------------------------------------------------------------
# 查询 → 说法
# ---------------------------------------------------------------------------


def _simp(s: str) -> str:
    return R._simplify(s or "")


def _query_terms(query: str) -> list[str]:
    q = R._prepare_query(query)
    seen: list[str] = []
    for t in R.tokenize(q, keep_image_unigrams=True):
        if t and t not in seen:
            seen.append(t)
    return seen


def _intent_groups(query: str) -> tuple[set[str], set[str]]:
    """查询里真正出现的说法所在同义组：返回（同组其他说法, 组对应标签）。"""
    q = _simp(R._collapse_whitespace(R._prepare_query(query)))
    syn: set[str] = set()
    tags: set[str] = set()
    groups = [(tuple(g.terms), tuple(g.tags)) for g in R.SYNONYM_GROUPS if g.apply == "intent"]
    groups += [((w,), tuple(m)) for w, m in R.INTENT_SYNONYMS.items()]
    claimed: list[str] = []
    for terms, gtags in sorted(groups, key=lambda g: -max(len(t) for t in g[0])):
        hit = [t for t in terms if t and t in q and not any(t in c and t != c for c in claimed)]
        if not hit:
            continue
        claimed.extend(hit)
        syn.update(t for t in terms if len(t) >= 2)
        tags.update(t for t in gtags if t)
    theme = R.resolve_social_theme(query)
    if theme:
        tags.add(theme)
        for raw, tag in R._SOCIAL_THEME_SYNONYM_PAIRS:
            if tag == theme and len(raw) >= 2:
                syn.add(raw)
    return syn, tags


# 规范标签 → 近代白话正文里表达同一意思的说法。只用于展示摘句的挑选。
# 每项为 (说法, 是否强线索)。单字线索只作弱证据。
TAG_CUES: dict[str, tuple[str, ...]] = {
    "暴政": (
        "虐杀", "杀害", "屠杀", "屠戮", "杀戮", "凶残", "枪毙", "开枪", "中弹", "弹雨", "棍棒",
        "被捕", "被杀", "遇害", "喋血", "暴行", "镇压", "压迫", "鹰犬", "杀人", "血迹", "血痕",
    ),
    "疾苦": ("饥", "饿", "逃荒", "乞", "穷苦", "受苦", "苦楚", "苦难", "流离"),
    "破败": ("荒芜", "荒凉", "荒村", "萧索", "败落", "残破", "废墟", "瓦砾"),
    "兴亡": ("亡国", "兴亡", "兴衰", "盛衰", "朝代"),
    "繁华": ("繁华", "热闹", "兴隆"),
    "盛世": ("太平", "盛世"),
    "腐败": ("贪污", "贿赂", "舞弊"),
    "友情": (
        "朋友", "友人", "好友", "友情", "友爱", "至友", "故人", "旧友", "同伴",
        "交情", "知己", "惜别", "相知",
    ),
    "思念": ("回忆", "记得", "想起", "记起", "怀念", "想念", "追怀", "不能忘记", "时时记起", "纪念", "记念"),
    "追忆": ("回忆", "记得", "想起", "记起", "怀念", "追怀", "不能忘记", "时时记起", "从前", "那时", "儿时", "幼时", "当年"),
    "思乡": ("故乡", "家乡", "老家", "乡间"),
    "故乡": ("故乡", "家乡", "老家", "乡间"),
    "母亲": ("母亲", "母亲", "妈妈", "娘", "先母", "母亲"),
    "母爱": ("母亲", "妈妈", "娘", "先母"),
    "父亲": ("父亲", "爸爸", "爹爹", "先父", "先君", "老子"),
    "父爱": ("父亲", "爸爸", "爹爹", "先父", "先君"),
    "亲情": ("母亲", "父亲", "祖母", "兄弟"),
    "喜悦": ("高兴", "快乐", "欢喜", "喜欢", "笑"),
    "欢愉": ("高兴", "快乐", "欢喜"),
    "乐观": ("高兴", "快乐"),
    "孤独": ("寂寞", "孤单", "孤独"),
    "寂寞": ("寂寞", "孤单", "孤独"),
    "愁苦": ("愁", "难过", "伤心", "悲哀", "悲凉"),
    "忧思": ("愁", "忧"),
    "惆怅": ("惆怅", "悲哀"),
    "凄婉": ("悲哀", "悲凉"),
    # 悔恨：除「悔」字外，也认近代白话里写追悔的说法（补过、心很沉重、宽恕、铅块般的沉重）
    "悔恨": ("后悔", "懊悔", "懊恨", "悔恨", "悔", "可惜", "补过", "沉重", "宽恕", "铅块"),
    "无奈": ("无奈何", "没奈何"),
    "春天": ("春天", "春"),
    "冬天": ("冬天", "冬季", "冬"),
    "童年": ("儿时", "幼时", "小时候", "童年"),
    "惜时": ("日子", "时间"),
}

# 意象：正文里能认作该意象的说法；单字只在不是别的词的一部分时才算。
IMAGE_SINGLE_EXCLUDE: dict[str, tuple[str, ...]] = {
    "莲": ("木莲", "莲房",),
    "兰": ("梅兰芳", "呼兰", "龙舌兰", "珠兰", "玉兰", "兰草"),
    "梅": ("梅花鹿", "梅雨", "梅子", "青梅"),
}


def _strip_words(s: str, words: tuple[str, ...]) -> str:
    for w in sorted(words, key=len, reverse=True):
        if w:
            s = s.replace(w, "　" * len(w))
    return s


def _image_families(query: str) -> list:
    q = R._prepare_query(query)
    names = R.images_of_query(q)
    return [fam for fam in R._IMAGE_FAMILIES if fam.name in names]


def _is_cjk(ch: str) -> bool:
    return bool(ch) and "\u4e00" <= ch <= "\u9fff"


def _single_char_hits(ss: str, ch: str, extra_excl: tuple[str, ...]) -> int:
    """单字意象出现次数，排除它只是别的词一部分的情形。"""
    blob = ss
    for w in extra_excl:
        blob = blob.replace(w, "　" * len(w))
    return blob.count(ch)


STRONG_CUES = frozenset({
    "虐杀", "杀害", "屠杀", "屠戮", "杀戮", "凶残", "枪毙", "喋血", "镇压",
})
CUE_STRONG_BONUS = 0.15
# 悔恨的具体说法优先于「悲哀」这类泛情绪说法，免得开头一句只写悲哀就压过后面真正写追悔的句子
REGRET_CUES = frozenset({"补过", "沉重", "宽恕", "铅块", "后悔", "懊悔", "懊恨", "悔恨"})
REGRET_BONUS = 0.15

# 回忆类查询：明确写出怀念、追念的说法，优先于顺带出现的「记得」「回忆到」。
# 「记得她自己说过，她的名字……」只是顺带一提；「记得最清楚」「我还记得」才是在追忆。
RECALL_STRONG = (
    "记得最清楚", "我还记得", "惜别", "侍膝下", "生死永诀",
)
RECALL_STRONG_BONUS = 0.6
# 「回忆到前几天的一件事」这类只是把叙述引到另一件事上，不是在怀念。
RECALL_NARRATIVE = ("回忆到前几天", "回忆到那时", "回忆起前几天")

# 回忆/怀念类查询里，句子虽有「记起」「记得」，却说的是想不起来，不算回忆的句子。
RECALL_TAGS = frozenset({"思念", "追忆"})
RECALL_WORDS = ("记起", "记得", "想起", "回忆", "记忆", "忆及")
FAILED_RECALL = ("没有影像", "没有言辞", "记不起", "想不起", "回忆不起", "记不清", "想不清", "无从想起")


def _failed_recall(ss: str) -> bool:
    return any(w in ss for w in RECALL_WORDS) and any(w in ss for w in FAILED_RECALL)


class _Evidence:
    def __init__(self, query: str) -> None:
        q = _simp(R._collapse_whitespace(R._prepare_query(query)))
        self.query = q
        self.terms: dict[str, float] = {}

        def add(term: str, w: float) -> None:
            term = _simp(term)
            if len(term) >= 1:
                self.terms[term] = max(self.terms.get(term, 0.0), w)

        if len(q) >= 2:
            add(q, W_QUERY)
        for t in _query_terms(query):
            # 只认查询里真实出现的词，不认分词切出的跨词碎片（如「思念故乡」里的「念故」）
            if len(t) >= 2 and _simp(t) in q:
                add(t, W_QUERY)
        syn, tags = _intent_groups(query)
        for t in syn:
            add(t, W_SYNONYM)
        self.tags = tags
        self.recall_query = bool(tags & RECALL_TAGS)
        # 组合查询里点名了具体关系（朋友/友人）时，关系线索优先于回忆类线索：
        # 「怀念朋友」下《藤野先生》应取写师生情谊的句子，而不是只写「回忆到」的句子。
        relation_first = bool(tags & {"友情", "友人"}) and bool(tags & {"思念", "追忆"})
        for tag in sorted(tags):
            if len(tag) >= 2:
                add(tag, W_TAG_WORD)
            for cue in TAG_CUES.get(tag, ()):  # 标签在近代白话里的说法
                w = W_CUE if len(cue) >= 2 else W_CUE * CUE_UNIGRAM_FACTOR
                if relation_first and tag in ("友情", "友人"):
                    w = W_QUERY
                add(cue, w)
        self.images = _image_families(query)
        self.image_words: list[tuple[str, ...]] = []
        self.image_bare: list[tuple[str, tuple[str, ...]]] = []
        self.image_excl: list[str] = []
        for fam in self.images:
            words: list[str] = []
            for w in (*fam.cues, *fam.lexical, *fam.exact_tags, *fam.scenic_words, *fam.query_terms):
                if w and len(w) >= 2 and w not in words:
                    words.append(w)
            self.image_words.append(tuple(words))
            excl = tuple(fam.exclusions) + IMAGE_SINGLE_EXCLUDE.get(fam.name, ())
            for ch in fam.bare_chars:
                excl = excl + IMAGE_SINGLE_EXCLUDE.get(ch, ())
                self.image_bare.append((ch, excl))
            for w in excl:
                # 查询本身点名的词（如直接搜「木莲」）不算偶合
                if w and w not in q and w not in self.image_excl:
                    self.image_excl.append(w)
        # 意象的偶合词（梅花鹿、梅兰芳、呼兰河…）里含着的字不算查询词命中，见 sentence_score

    def sentence_score(self, s: str) -> float:
        ss = _simp(s)
        if self.image_excl:
            ss = _strip_words(ss, tuple(_simp(w) for w in self.image_excl))
        best = 0.0
        for t, w in self.terms.items():
            if t in ss:
                best = max(best, w)
        for words in self.image_words:
            if any(w in ss for w in words):
                best = max(best, 1.2)
        if best < 1.2:
            for ch, excl in self.image_bare:
                if _single_char_hits(ss, ch, excl) > 0:
                    # 单字意象：只有独立成词或处在常见搭配里才算，避免「木莲」「梅兰芳」这类偶合
                    best = max(best, 0.9)
        if best <= 0:
            # 怀念的句子不一定带「记得」「回忆」字样，如写着「惜别」的照片、侍奉膝下的追悔
            if self.recall_query and any(w in ss for w in RECALL_STRONG):
                best = W_CUE
            else:
                return 0.0
        # 一句里出现多个说法不额外加分：同分时取更靠前的句子，免得两个弱线索压过前面更直接的一句。
        # 只对更能体现主题的强线索（如暴政之于「虐杀」「凶残」）略加分。
        if any(w in ss for w in STRONG_CUES if w in self.terms):
            best += CUE_STRONG_BONUS
        if any(w in ss for w in REGRET_CUES if w in self.terms):
            best += REGRET_BONUS
        if self.recall_query:
            if any(w in ss for w in RECALL_STRONG):
                best += RECALL_STRONG_BONUS
            if any(w in ss for w in RECALL_NARRATIVE):
                best = min(best, W_CUE * CUE_UNIGRAM_FACTOR)
        if self.recall_query and _failed_recall(ss):
            return 0.0
        return best


def relevant_excerpt(text: str, query: str) -> str:
    units = _sentence_units(text)
    if len(units) <= 1:
        return opening_excerpt(text)
    before, after = quote_states(text)
    ev = _Evidence(query)
    sents = [text[a:b] for a, b in units]
    scores = [ev.sentence_score(s) for s in sents]
    if max(scores) <= 0:
        return opening_excerpt(text)

    best = None
    m = len(units)
    for i in range(m):
        for j in range(i, min(m, i + MAX_WINDOW_SENTENCES)):
            a, b = units[j]
            if j > i and "\n" in text[units[j - 1][1] : a]:
                # 跨段只允许在引语未闭合时继续，以便把同一段引语说完
                if before[a] == 0:
                    break
            if not (_ends_complete(text, a, b) or j == m - 1):
                continue
            clen = _content_len(text[units[i][0] : b])
            if clen > EXCERPT_MAX_LEN and j > i:
                break
            window = scores[i : j + 1]
            matched = sorted([x for x in window if x > 0], reverse=True)
            if not matched:
                continue
            unmatched = len(window) - len(matched)
            val = matched[0]
            val -= 0.15 * unmatched
            if clen > EXCERPT_TARGET_LEN:
                val -= (clen - EXCERPT_TARGET_LEN) / 150.0
            if clen < SHORT_LEN:
                val -= 0.04 * (SHORT_LEN - clen)
            start = units[i][0]
            if not _quotes_paired(text, before, after, start, b):
                continue
            key = (round(val, 6), -i, clen)
            if best is None or key > best[0]:
                best = (key, start, b)
    if best is None:
        return opening_excerpt(text)
    start, end = best[1], best[2]
    end2 = _finish_lead_in(text, units, start, end, before, after)
    return text[start:end2].strip()


def _span_index_ending_at(spans: list[tuple[int, int]], end: int) -> int:
    for k, (a, b) in enumerate(spans):
        if b == end:
            return k
    return -1


def _finish_lead_in(text, units, start, end, before, after) -> int:
    """摘句若停在「……问道：」这类引出下文的句子上，把紧接着的原句一并带上（须仍成对、不太长）。"""
    k = _span_index_ending_at(units, end)
    guard = 0
    while k != -1 and k + 1 < len(units) and guard < 4:
        tail = text[units[k][0] : units[k][1]].rstrip()
        while tail and tail[-1] in _CLOSE_CHARS:
            tail = tail[:-1].rstrip()
        if not tail.endswith(("：", ":", "——")):
            break
        nxt_b = units[k + 1][1]
        # 引出的话若是引语，带到引语结束
        while not _quotes_paired(text, before, after, start, nxt_b):
            nk = _span_index_ending_at(units, nxt_b)
            if nk == -1 or nk + 1 >= len(units):
                return end
            nxt_b = units[nk + 1][1]
        if _content_len(text[start:nxt_b]) > EXCERPT_MAX_LEN + 40:
            break
        end = nxt_b
        k = _span_index_ending_at(units, end)
        guard += 1
    if not _quotes_paired(text, before, after, start, end):
        return end
    return end


def display_text(entry: Entry, query: str, pure_author: bool) -> str:
    if not is_modern_long_prose(entry):
        return entry.text
    if pure_author:
        return opening_excerpt(entry.text)
    return relevant_excerpt(entry.text, query)
