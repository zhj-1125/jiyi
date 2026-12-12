"use strict";

/**
 * 近代长文结果的展示摘句（与 app/jiyi/excerpt.py 行为一致）。
 *
 * 只改「民国时期、体裁为文」的长文在结果里展示的 text：按当前检索（查询词、同义说法、
 * 映射到的规范标签及其在近代白话里的常见说法）挑出原文中连续的一句或相邻几句完整句子；
 * 纯作者检索时取开头的一小段。摘句一律停在完整句子处，引号成对。不参与检索、打分和挑选。
 * 内部一律按 Unicode 码点（Array.from）处理，避免扩展区汉字（如 𪿫）造成下标偏差。
 */

var retrieve = require("./retrieve.js");
var C = require("../data/retrieve-const.json");

var MODERN_PROSE_DYNASTY = "民国";
var MODERN_PROSE_MIN_LEN = 300; // 最短的一篇是《立论》342 字
var EXCERPT_TARGET_LEN = 90;
var EXCERPT_MAX_LEN = 160;
var OPENING_TARGET_LEN = 70;
var OPENING_MAX_LEN = 120;
var OPENING_HARD_MAX = 200; // 为闭合引号可以放宽到这里
var MAX_WINDOW_SENTENCES = 4;
var SHORT_LEN = 18;

var W_QUERY = 1.3;
var W_SYNONYM = 1.1;
var W_TAG_WORD = 1.0;
var W_CUE = 0.8;
var CUE_UNIGRAM_FACTOR = 0.6;
var CUE_STRONG_BONUS = 0.15;
// 悔恨的具体说法优先于「悲哀」这类泛情绪说法，免得开头一句只写悲哀就压过后面真正写追悔的句子
var REGRET_CUES = new Set(["补过", "沉重", "宽恕", "铅块", "后悔", "懊悔", "懊恨", "悔恨"]);
var REGRET_BONUS = 0.15;

// 回忆/怀念类查询里，句子虽有「记起」「记得」，却说的是想不起来，不算回忆的句子。
var RECALL_TAGS = ["思念", "追忆"];
var RECALL_WORDS = ["记起", "记得", "想起", "回忆", "记忆", "忆及"];
// 回忆类查询：明确写出怀念、追念的说法，优先于顺带出现的「记得」「回忆到」。
var RECALL_STRONG = ["记得最清楚", "我还记得", "惜别", "侍膝下", "生死永诀"];
var RECALL_STRONG_BONUS = 0.6;
// 「回忆到前几天的一件事」这类只是把叙述引到另一件事上，不是在怀念。
var RECALL_NARRATIVE = ["回忆到前几天", "回忆到那时", "回忆起前几天"];
function hasAny(ss, words) {
  return words.some(function (w) { return ss.indexOf(w) >= 0; });
}

var FAILED_RECALL = ["没有影像", "没有言辞", "记不起", "想不起", "回忆不起", "记不清", "想不清", "无从想起"];

function failedRecall(ss) {
  var hasRecall = RECALL_WORDS.some(function (w) { return ss.indexOf(w) >= 0; });
  var failed = FAILED_RECALL.some(function (w) { return ss.indexOf(w) >= 0; });
  return hasRecall && failed;
}

var END_CHARS = new Set(Array.from("。！？!?"));
var CLOSE_CHARS = new Set(Array.from("”’」』）)\"'"));
var TERMINAL = new Set(Array.from("。！？!?…"));
var OPEN_QUOTES = { "‘": "’", "“": "”", "「": "」", "『": "』" };
var OPEN_BRACKETS = { "（": "）", "(": ")", "【": "】" };
var BRACKET_CLOSES = new Set(["）", ")", "】"]);
var SECTION_MARK = /^[一二三四五六七八九十]+$|^[（(].*[）)]$/;

// 规范标签 → 近代白话正文里表达同一意思的说法。只用于展示摘句的挑选。
var TAG_CUES = {
  "暴政": ["虐杀", "杀害", "屠杀", "屠戮", "杀戮", "凶残", "枪毙", "开枪", "中弹", "弹雨", "棍棒", "被捕", "被杀", "遇害", "喋血", "暴行", "镇压", "压迫", "鹰犬", "杀人", "血迹", "血痕"],
  "疾苦": ["饥", "饿", "逃荒", "乞", "穷苦", "受苦", "苦楚", "苦难", "流离"],
  "破败": ["荒芜", "荒凉", "荒村", "萧索", "败落", "残破", "废墟", "瓦砾"],
  "兴亡": ["亡国", "兴亡", "兴衰", "盛衰", "朝代"],
  "繁华": ["繁华", "热闹", "兴隆"],
  "盛世": ["太平", "盛世"],
  "腐败": ["贪污", "贿赂", "舞弊"],
  "友情": ["朋友", "友人", "好友", "友情", "友爱", "至友", "故人", "旧友", "同伴", "交情", "知己", "惜别", "相知"],
  "思念": ["回忆", "记得", "想起", "记起", "怀念", "想念", "追怀", "不能忘记", "时时记起", "纪念", "记念"],
  "追忆": ["回忆", "记得", "想起", "记起", "怀念", "追怀", "不能忘记", "时时记起", "从前", "那时", "儿时", "幼时", "当年"],
  "思乡": ["故乡", "家乡", "老家", "乡间"],
  "故乡": ["故乡", "家乡", "老家", "乡间"],
  "母亲": ["母亲", "妈妈", "娘", "先母"],
  "母爱": ["母亲", "妈妈", "娘", "先母"],
  "父亲": ["父亲", "爸爸", "爹爹", "先父", "先君", "老子"],
  "父爱": ["父亲", "爸爸", "爹爹", "先父", "先君"],
  "亲情": ["母亲", "父亲", "祖母", "兄弟"],
  "喜悦": ["高兴", "快乐", "欢喜", "喜欢", "笑"],
  "欢愉": ["高兴", "快乐", "欢喜"],
  "乐观": ["高兴", "快乐"],
  "孤独": ["寂寞", "孤单", "孤独"],
  "寂寞": ["寂寞", "孤单", "孤独"],
  "愁苦": ["愁", "难过", "伤心", "悲哀", "悲凉"],
  "忧思": ["愁", "忧"],
  "惆怅": ["惆怅", "悲哀"],
  "凄婉": ["悲哀", "悲凉"],
  // 悔恨：除「悔」字外，也认近代白话里写追悔的说法（补过、心很沉重、宽恕、铅块般的沉重）
  "悔恨": ["后悔", "懊悔", "懊恨", "悔恨", "悔", "可惜", "补过", "沉重", "宽恕", "铅块"],
  "无奈": ["无奈何", "没奈何"],
  "春天": ["春天", "春"],
  "冬天": ["冬天", "冬季", "冬"],
  "童年": ["儿时", "幼时", "小时候", "童年"],
  "惜时": ["日子", "时间"]
};

var STRONG_CUES = new Set(["虐杀", "杀害", "屠杀", "屠戮", "杀戮", "凶残", "枪毙", "喋血", "镇压"]);

// 意象：单字或双字说法只是别的词一部分时不算（木莲、梅花鹿、梅兰芳、呼兰河……）。
var IMAGE_SINGLE_EXCLUDE = {
  "莲": ["木莲", "莲房"],
  "兰": ["梅兰芳", "呼兰", "龙舌兰", "珠兰", "玉兰", "兰草"],
  "梅": ["梅花鹿", "梅雨", "梅子", "青梅"]
};

function cp(text) {
  return Array.from(text || "");
}

function isSpace(ch) {
  return /\s/.test(ch) || ch === "\u3000" || ch === "\ufeff";
}

function pyStrip(chars) {
  var a = 0;
  var b = chars.length;
  while (a < b && isSpace(chars[a])) a++;
  while (b > a && isSpace(chars[b - 1])) b--;
  return chars.slice(a, b);
}

function pyStripStr(s) {
  return pyStrip(cp(s)).join("");
}

function pyRstrip(chars) {
  var b = chars.length;
  while (b > 0 && isSpace(chars[b - 1])) b--;
  return chars.slice(0, b);
}

function contentLen(chars) {
  var n = 0;
  for (var i = 0; i < chars.length; i++) if (!isSpace(chars[i])) n++;
  return n;
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isModernLongProse(entry) {
  // 正式语料里体裁为「文」的条目 id 一律以 prose- 开头；精简语料不带 genre，故用 id 前缀 + 朝代 + 长度。
  if (pyStripStr(entry.dynasty || "") !== MODERN_PROSE_DYNASTY) return false;
  if (String(entry.id || "").indexOf("prose-") !== 0) return false;
  return cp(entry.text || "").length >= MODERN_PROSE_MIN_LEN;
}

// ---------------------------------------------------------------------------
// 引号
// ---------------------------------------------------------------------------

function isApostrophe(t, i) {
  if (t[i] !== "’" || i === 0) return false;
  return /[A-Za-z]/.test(t[i - 1]);
}

function atParagraphStart(t, i) {
  var j = i - 1;
  while (j >= 0 && (t[j] === " " || t[j] === "\t" || t[j] === "\u3000")) j--;
  return j < 0 || t[j] === "\n";
}

function quoteStates(t) {
  var n = t.length;
  var before = new Array(n + 1).fill(0);
  var after = new Array(n + 1).fill(0);
  var stack = [];
  var closes = new Set(["”", "’", "」", "』"]);
  for (var i = 0; i < n; i++) {
    before[i] = stack.length;
    var ch = t[i];
    if (has(OPEN_QUOTES, ch)) {
      if (ch === "‘" && stack.length && stack[stack.length - 1] === "’" && atParagraphStart(t, i)) {
        // 跨段引语的续段标记
      } else {
        stack.push(OPEN_QUOTES[ch]);
      }
    } else if (closes.has(ch)) {
      if (!isApostrophe(t, i) && stack.indexOf(ch) >= 0) {
        var k = stack.length - 1;
        while (k >= 0 && stack[k] !== ch) k--;
        if (k >= 0) stack = stack.slice(0, k);
      }
    }
    after[i] = stack.length;
  }
  before[n] = stack.length;
  after[n] = stack.length;
  return [before, after];
}

function quotesPaired(before, after, start, end) {
  var base = before[start];
  if (after[end - 1] !== base) return false;
  for (var i = start; i < end; i++) {
    if (before[i] < base || after[i] < base) return false;
  }
  return true;
}

function splitSentences(text) {
  var t = cp(text);
  var spans = [];
  var n = t.length;
  var start = 0;
  var i = 0;
  var stack = [];
  while (i < n) {
    var ch = t[i];
    if (ch === "\n") {
      var j = i;
      while (j < n && (t[j] === "\n" || t[j] === " " || t[j] === "\t" || t[j] === "\u3000")) j++;
      if (pyStrip(t.slice(start, i)).length) spans.push([start, i]);
      start = j;
      i = j;
      stack = [];
      continue;
    }
    if (has(OPEN_QUOTES, ch)) {
      stack.push(OPEN_QUOTES[ch]);
      i++;
      continue;
    }
    if (has(OPEN_BRACKETS, ch)) {
      stack.push(OPEN_BRACKETS[ch]);
      i++;
      continue;
    }
    if (stack.length && ch === stack[stack.length - 1]) {
      stack.pop();
      i++;
      continue;
    }
    var inBracket = stack.length > 0 && BRACKET_CLOSES.has(stack[stack.length - 1]);
    if (inBracket) {
      i++;
      continue;
    }
    var boundary = false;
    if (END_CHARS.has(ch)) {
      boundary = true;
    } else if (ch === "…") {
      var k = i;
      while (k < n && t[k] === "…") k++;
      var m = k;
      while (m < n && CLOSE_CHARS.has(t[m])) m++;
      if (m >= n || t[m] === "\n" || m > k) boundary = true;
      if (!boundary) {
        i = k;
        continue;
      }
    }
    if (boundary) {
      var jj = i + 1;
      while (jj < n && (END_CHARS.has(t[jj]) || t[jj] === "…")) jj++;
      while (jj < n && CLOSE_CHARS.has(t[jj])) jj++;
      for (var q = i + 1; q < jj; q++) {
        if (stack.length && t[q] === stack[stack.length - 1]) stack.pop();
      }
      spans.push([start, jj]);
      start = jj;
      i = jj;
      continue;
    }
    i++;
  }
  if (start < n && pyStrip(t.slice(start, n)).length) spans.push([start, n]);
  return spans;
}

function isBracketedNote(chars) {
  var t = pyStrip(chars);
  return (
    t.length >= 2 &&
    has(OPEN_BRACKETS, t[0]) &&
    BRACKET_CLOSES.has(t[t.length - 1])
  );
}

function endsComplete(t, a, b) {
  var s = pyRstrip(t.slice(a, b));
  while (s.length && CLOSE_CHARS.has(s[s.length - 1])) s = pyRstrip(s.slice(0, s.length - 1));
  if (!s.length) return false;
  return TERMINAL.has(s[s.length - 1]);
}

var INTERJECTION = /^[\u4e00-\u9fff]{1,2}[！!]$/;

function sentenceUnits(text, t) {
  // 句子区间；括号说明并入前一句不作独立摘句。
  // 「阿！」这类单独的短感叹句并入同段紧接的下一句，合起来才是完整的一句
  //（「阿！这不是我二十年来时时记得的故乡？」）。
  var spans = splitSentences(text);
  var kept = [];
  for (var i = 0; i < spans.length; i++) {
    if (isBracketedNote(t.slice(spans[i][0], spans[i][1])) && kept.length) continue;
    kept.push(spans[i]);
  }
  var out = [];
  var k = 0;
  while (k < kept.length) {
    var a = kept[k][0];
    var b = kept[k][1];
    if (
      k + 1 < kept.length &&
      INTERJECTION.test(pyStrip(t.slice(a, b)).join("")) &&
      t.slice(b, kept[k + 1][0]).indexOf("\n") < 0
    ) {
      out.push([a, kept[k + 1][1]]);
      k += 2;
      continue;
    }
    out.push([a, b]);
    k += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 开头一小段
// ---------------------------------------------------------------------------

function openingExcerpt(text) {
  var t = cp(text);
  var units = sentenceUnits(text, t);
  if (!units.length) return text;
  var st = quoteStates(t);
  var before = st[0];
  var after = st[1];
  var idx = 0;
  while (idx < units.length - 1 && SECTION_MARK.test(pyStrip(t.slice(units[idx][0], units[idx][1])).join(""))) idx++;
  var first = idx;
  var start = units[first][0];
  var candidates = [];
  var total = 0;
  var k = first;
  while (k < units.length) {
    var a = units[k][0];
    var b = units[k][1];
    var piece = contentLen(t.slice(a, b));
    if (k > first && total + piece > OPENING_HARD_MAX) break;
    total += piece;
    if (endsComplete(t, a, b) || k === units.length - 1) candidates.push([b, total]);
    k++;
    if (total >= OPENING_HARD_MAX) break;
  }
  function ok(end) {
    return quotesPaired(before, after, start, end);
  }
  var c;
  for (c = 0; c < candidates.length; c++) {
    if (candidates[c][1] > OPENING_MAX_LEN) break;
    if (candidates[c][1] >= OPENING_TARGET_LEN && ok(candidates[c][0])) {
      return pyStrip(t.slice(start, candidates[c][0])).join("");
    }
  }
  var within = candidates.filter(function (x) { return x[1] <= OPENING_MAX_LEN && ok(x[0]); });
  if (within.length) {
    var lastEnd = within[within.length - 1][0];
    for (c = 0; c < candidates.length; c++) {
      var end = candidates[c][0];
      var clen = candidates[c][1];
      if (clen > OPENING_MAX_LEN && clen <= OPENING_HARD_MAX && ok(end)) {
        if (before[lastEnd] > 0) return pyStrip(t.slice(start, end)).join("");
        break;
      }
    }
    return pyStrip(t.slice(start, lastEnd)).join("");
  }
  for (c = 0; c < candidates.length; c++) {
    if (ok(candidates[c][0])) return pyStrip(t.slice(start, candidates[c][0])).join("");
  }
  return pyStrip(t.slice(start, units[first][1])).join("");
}

// ---------------------------------------------------------------------------
// 查询 → 说法
// ---------------------------------------------------------------------------

function simp(s) {
  return retrieve.simplify(s || "");
}

function queryTerms(query) {
  var q = retrieve.prepareQuery(query);
  var seen = [];
  var toks = retrieve.tokenize(q, true);
  for (var i = 0; i < toks.length; i++) {
    if (toks[i] && seen.indexOf(toks[i]) < 0) seen.push(toks[i]);
  }
  return seen;
}

function cmpStr(a, b) {
  var x = cp(a);
  var y = cp(b);
  var n = Math.min(x.length, y.length);
  for (var i = 0; i < n; i++) {
    var cx = x[i].codePointAt(0);
    var cy = y[i].codePointAt(0);
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
  if (x.length === y.length) return 0;
  return x.length < y.length ? -1 : 1;
}

function intentGroups(query) {
  var q = cp(retrieve.prepareQuery(query)).filter(function (ch) { return !isSpace(ch); }).join("");
  q = retrieve.simplify(q);
  var syn = new Set();
  var tags = new Set();
  var groups = [];
  var sg = C.SYNONYM_GROUPS || [];
  for (var i = 0; i < sg.length; i++) {
    if (sg[i].apply === "intent") groups.push([sg[i].terms || [], sg[i].tags || []]);
  }
  var keys = Object.keys(C.INTENT_SYNONYMS || {}).sort(cmpStr);
  for (var j = 0; j < keys.length; j++) groups.push([[keys[j]], C.INTENT_SYNONYMS[keys[j]] || []]);
  var indexed = groups.map(function (g, ix) { return [g, ix]; });
  indexed.sort(function (a, b) {
    var la = Math.max.apply(null, a[0][0].map(function (t) { return cp(t).length; }));
    var lb = Math.max.apply(null, b[0][0].map(function (t) { return cp(t).length; }));
    if (lb !== la) return lb - la;
    return a[1] - b[1];
  });
  var claimed = [];
  for (var g = 0; g < indexed.length; g++) {
    var terms = indexed[g][0][0];
    var gtags = indexed[g][0][1];
    var hit = terms.filter(function (t) {
      if (!t || q.indexOf(t) < 0) return false;
      for (var c = 0; c < claimed.length; c++) {
        if (claimed[c].indexOf(t) >= 0 && t !== claimed[c]) return false;
      }
      return true;
    });
    if (!hit.length) continue;
    claimed = claimed.concat(hit);
    for (var a = 0; a < terms.length; a++) if (cp(terms[a]).length >= 2) syn.add(terms[a]);
    for (var b = 0; b < gtags.length; b++) if (gtags[b]) tags.add(gtags[b]);
  }
  var theme = retrieve.resolveSocialTheme(query);
  if (theme) {
    tags.add(theme);
    var pairs = C.SOCIAL_THEME_SYNONYM_PAIRS || [];
    for (var s = 0; s < pairs.length; s++) {
      if (pairs[s][1] === theme && cp(pairs[s][0]).length >= 2) syn.add(pairs[s][0]);
    }
  }
  return [syn, tags];
}

function imageFamilies(query) {
  var q = retrieve.prepareQuery(query);
  var names = retrieve.imagesOfQuery(q);
  var out = [];
  var fam0 = C.IMAGE_FAMILIES || [];
  for (var i = 0; i < fam0.length; i++) {
    var fam = fam0[i];
    if (names.has ? names.has(fam.name) : names.indexOf(fam.name) >= 0) out.push(fam);
  }
  return out;
}

function singleCharHits(ss, ch, excl) {
  var blob = ss;
  for (var i = 0; i < excl.length; i++) {
    if (excl[i]) blob = blob.split(excl[i]).join(new Array(cp(excl[i]).length + 1).join("　"));
  }
  return blob.split(ch).length - 1;
}

function stripWords(s, words) {
  var ws = words.slice().sort(function (a, b) {
    var la = cp(a).length;
    var lb = cp(b).length;
    return lb - la;
  });
  for (var i = 0; i < ws.length; i++) {
    if (ws[i]) s = s.split(ws[i]).join(new Array(cp(ws[i]).length + 1).join("　"));
  }
  return s;
}

function Evidence(query) {
  var q = cp(retrieve.prepareQuery(query)).filter(function (ch) { return !isSpace(ch); }).join("");
  q = retrieve.simplify(q);
  this.query = q;
  this.terms = Object.create(null);
  var self = this;
  function add(term, w) {
    term = simp(term);
    if (cp(term).length >= 1) {
      if (!(term in self.terms) || w > self.terms[term]) self.terms[term] = w;
    }
  }
  if (cp(q).length >= 2) add(q, W_QUERY);
  var qt = queryTerms(query);
  for (var i = 0; i < qt.length; i++) {
    // 只认查询里真实出现的词，不认分词切出的跨词碎片（如「思念故乡」里的「念故」）
    if (cp(qt[i]).length >= 2 && q.indexOf(simp(qt[i])) >= 0) add(qt[i], W_QUERY);
  }
  var ig = intentGroups(query);
  var syn = ig[0];
  var tags = ig[1];
  syn.forEach(function (t) { add(t, W_SYNONYM); });
  this.tags = tags;
  this.recallQuery = RECALL_TAGS.some(function (t) { return tags.has(t); });
  var relationFirst = (tags.has("友情") || tags.has("友人")) && (tags.has("思念") || tags.has("追忆"));
  Array.from(tags).sort(cmpStr).forEach(function (tag) {
    if (cp(tag).length >= 2) add(tag, W_TAG_WORD);
    var cues = has(TAG_CUES, tag) ? TAG_CUES[tag] : [];
    for (var c = 0; c < cues.length; c++) {
      var cue = cues[c];
      var w = cp(cue).length >= 2 ? W_CUE : W_CUE * CUE_UNIGRAM_FACTOR;
      if (relationFirst && (tag === "友情" || tag === "友人")) w = W_QUERY;
      add(cue, w);
    }
  });
  this.imageWords = [];
  this.imageBare = [];
  this.imageExcl = [];
  var fams = imageFamilies(query);
  for (var f = 0; f < fams.length; f++) {
    var fam = fams[f];
    var words = [];
    var all = [].concat(fam.cues || [], fam.lexical || [], fam.exact_tags || [], fam.scenic_words || [], fam.query_terms || []);
    for (var w2 = 0; w2 < all.length; w2++) {
      if (all[w2] && cp(all[w2]).length >= 2 && words.indexOf(all[w2]) < 0) words.push(all[w2]);
    }
    this.imageWords.push(words);
    var excl = (fam.exclusions || []).concat(has(IMAGE_SINGLE_EXCLUDE, fam.name) ? IMAGE_SINGLE_EXCLUDE[fam.name] : []);
    var bare = fam.bare_chars || [];
    for (var bch = 0; bch < bare.length; bch++) {
      var ch = bare[bch];
      excl = excl.concat(has(IMAGE_SINGLE_EXCLUDE, ch) ? IMAGE_SINGLE_EXCLUDE[ch] : []);
      this.imageBare.push([ch, excl]);
    }
    for (var e = 0; e < excl.length; e++) {
      // 查询本身点名的词（如直接搜「木莲」）不算偶合
      if (excl[e] && q.indexOf(excl[e]) < 0 && this.imageExcl.indexOf(excl[e]) < 0) this.imageExcl.push(excl[e]);
    }
  }
}

Evidence.prototype.sentenceScore = function (s) {
  var ss = simp(s);
  if (this.imageExcl.length) {
    ss = stripWords(ss, this.imageExcl.map(function (w) { return simp(w); }));
  }
  var best = 0.0;
  var terms = this.terms;
  Object.keys(terms).forEach(function (t) {
    if (ss.indexOf(t) >= 0) best = Math.max(best, terms[t]);
  });
  for (var f = 0; f < this.imageWords.length; f++) {
    var words = this.imageWords[f];
    if (words.some(function (w) { return ss.indexOf(w) >= 0; })) best = Math.max(best, 1.2);
  }
  if (best < 1.2) {
    for (var b = 0; b < this.imageBare.length; b++) {
      if (singleCharHits(ss, this.imageBare[b][0], this.imageBare[b][1]) > 0) best = Math.max(best, 0.9);
    }
  }
  if (best <= 0) {
    // 怀念的句子不一定带「记得」「回忆」字样，如写着「惜别」的照片、侍奉膝下的追悔
    if (this.recallQuery && hasAny(ss, RECALL_STRONG)) best = W_CUE;
    else return 0.0;
  }
  var strong = false;
  STRONG_CUES.forEach(function (w) {
    if (w in terms && ss.indexOf(w) >= 0) strong = true;
  });
  if (strong) best += CUE_STRONG_BONUS;
  var regret = false;
  REGRET_CUES.forEach(function (w) {
    if (w in terms && ss.indexOf(w) >= 0) regret = true;
  });
  if (regret) best += REGRET_BONUS;
  if (this.recallQuery) {
    if (hasAny(ss, RECALL_STRONG)) best += RECALL_STRONG_BONUS;
    if (hasAny(ss, RECALL_NARRATIVE)) best = Math.min(best, W_CUE * CUE_UNIGRAM_FACTOR);
  }
  if (this.recallQuery && failedRecall(ss)) return 0.0;
  return best;
};

function pyRound6(x) {
  var neg = x < 0;
  var v = Math.abs(x);
  var scaled = v * 1e6;
  var floor = Math.floor(scaled);
  var diff = scaled - floor;
  var r;
  if (Math.abs(diff - 0.5) < 1e-9) {
    var str = v.toFixed(20);
    var frac = str.split(".")[1] || "";
    var seventh = frac.charAt(6);
    var rest = frac.slice(7).replace(/0+$/, "");
    if (seventh > "5" || (seventh === "5" && rest)) r = floor + 1;
    else if (seventh < "5") r = floor;
    else r = floor % 2 === 0 ? floor : floor + 1;
  } else if (diff > 0.5) r = floor + 1;
  else r = floor;
  return (neg ? -r : r) / 1e6;
}

function keyGreater(a, b) {
  for (var i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function spanIndexEndingAt(spans, end) {
  for (var k = 0; k < spans.length; k++) if (spans[k][1] === end) return k;
  return -1;
}

function finishLeadIn(t, units, start, end, before, after) {
  var k = spanIndexEndingAt(units, end);
  var guard = 0;
  while (k !== -1 && k + 1 < units.length && guard < 4) {
    var tail = pyRstrip(t.slice(units[k][0], units[k][1]));
    while (tail.length && CLOSE_CHARS.has(tail[tail.length - 1])) tail = pyRstrip(tail.slice(0, tail.length - 1));
    var tailStr = tail.join("");
    if (!(tailStr.endsWith("：") || tailStr.endsWith(":") || tailStr.endsWith("——"))) break;
    var nxtB = units[k + 1][1];
    var failed = false;
    while (!quotesPaired(before, after, start, nxtB)) {
      var nk = spanIndexEndingAt(units, nxtB);
      if (nk === -1 || nk + 1 >= units.length) {
        failed = true;
        break;
      }
      nxtB = units[nk + 1][1];
    }
    if (failed) return end;
    if (contentLen(t.slice(start, nxtB)) > EXCERPT_MAX_LEN + 40) break;
    end = nxtB;
    k = spanIndexEndingAt(units, end);
    guard++;
  }
  return end;
}

function relevantExcerpt(text, query) {
  var t = cp(text);
  var units = sentenceUnits(text, t);
  if (units.length <= 1) return openingExcerpt(text);
  var st = quoteStates(t);
  var before = st[0];
  var after = st[1];
  var ev = new Evidence(query);
  var scores = units.map(function (sp) { return ev.sentenceScore(t.slice(sp[0], sp[1]).join("")); });
  var top = Math.max.apply(null, scores);
  if (top <= 0) return openingExcerpt(text);

  var best = null;
  var m = units.length;
  for (var i = 0; i < m; i++) {
    for (var j = i; j < Math.min(m, i + MAX_WINDOW_SENTENCES); j++) {
      var a = units[j][0];
      var b = units[j][1];
      if (j > i && t.slice(units[j - 1][1], a).indexOf("\n") >= 0) {
        // 跨段只允许在引语未闭合时继续，以便把同一段引语说完
        if (before[a] === 0) break;
      }
      if (!(endsComplete(t, a, b) || j === m - 1)) continue;
      var clen = contentLen(t.slice(units[i][0], b));
      if (clen > EXCERPT_MAX_LEN && j > i) break;
      var window = scores.slice(i, j + 1);
      var matched = window.filter(function (x) { return x > 0; }).sort(function (x, y) { return y - x; });
      if (!matched.length) continue;
      var unmatched = window.length - matched.length;
      var val = matched[0];
      val -= 0.15 * unmatched;
      if (clen > EXCERPT_TARGET_LEN) val -= (clen - EXCERPT_TARGET_LEN) / 150.0;
      if (clen < SHORT_LEN) val -= 0.04 * (SHORT_LEN - clen);
      var start = units[i][0];
      if (!quotesPaired(before, after, start, b)) continue;
      var key = [pyRound6(val), -i, clen];
      if (best === null || keyGreater(key, best[0])) best = [key, start, b];
    }
  }
  if (best === null) return openingExcerpt(text);
  var s0 = best[1];
  var e0 = best[2];
  var e2 = finishLeadIn(t, units, s0, e0, before, after);
  return pyStrip(t.slice(s0, e2)).join("");
}

function displayText(entry, query, pureAuthor) {
  if (!isModernLongProse(entry)) return entry.text;
  if (pureAuthor) return openingExcerpt(entry.text);
  return relevantExcerpt(entry.text, query);
}

module.exports = {
  isModernLongProse: isModernLongProse,
  splitSentences: splitSentences,
  openingExcerpt: openingExcerpt,
  relevantExcerpt: relevantExcerpt,
  displayText: displayText,
};
