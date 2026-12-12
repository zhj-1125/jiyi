"use strict";

var jieba = require("./jieba.js");
var C = require("../data/retrieve-const.json");

var WORD_RE = /[A-Za-z0-9]+/g;
var PAREN_TITLE_RE = /[（(][^）)]*[）)]/g;
var PUNCT = new Set(C.PUNCT.split(""));
var FUNC_CHARS = new Set(C.FUNC_CHARS.split(""));
var STOPWORDS = new Set(C.STOPWORDS);
var GENERIC_EMOTION_TAGS = new Set(C.GENERIC_EMOTION_TAGS);
var ZH_SIMP_TABLE = null;

function _buildZhTable() {
  if (ZH_SIMP_TABLE) return ZH_SIMP_TABLE;
  var map = Object.create(null);
  var trad = C.ZH_TRAD;
  var simp = C.ZH_SIMP;
  var tChars = Array.from(trad);
  var sChars = Array.from(simp);
  for (var i = 0; i < tChars.length; i++) map[tChars[i]] = sChars[i];
  ZH_SIMP_TABLE = map;
  return map;
}

function simplify(text) {
  var map = _buildZhTable();
  var chars = Array.from(text || "");
  for (var i = 0; i < chars.length; i++) {
    if (map[chars[i]]) chars[i] = map[chars[i]];
  }
  return chars.join("");
}

function prepareQuery(query) {
  var q = simplify((query || "").trim());
  var pairs = C.QUERY_SYNONYM_REWRITE || [];
  for (var i = 0; i < pairs.length; i++) {
    var src = pairs[i][0];
    var dst = pairs[i][1];
    if (src && q.indexOf(src) >= 0) q = q.split(src).join(dst);
  }
  return q;
}

function collapseWhitespace(text) {
  return String(text || "").split(/\s+/).join("");
}

function normalizeAuthorQuery(query) {
  return simplify(collapseWhitespace((query || "").trim()));
}

function compileAuthorQueryMap() {
  var out = Object.create(null);
  var pairs = C.AUTHOR_ALIAS_PAIRS || [];
  for (var i = 0; i < pairs.length; i++) {
    var key = normalizeAuthorQuery(pairs[i][0]);
    if (key) out[key] = pairs[i][1];
  }
  return out;
}

var AUTHOR_QUERY_MAP = compileAuthorQueryMap();
var AUTHOR_WITH_PERSON_WORKS = {};
(C.AUTHOR_WITH_PERSON_WORKS || []).forEach(function (name) { AUTHOR_WITH_PERSON_WORKS[name] = 1; });
var SYNONYM_TO_CANONICAL = C.SYNONYM_TO_CANONICAL || {};
var SPECIFIC_SYNONYMS = {};
(C.SPECIFIC_SYNONYMS || []).forEach(function (name) { SPECIFIC_SYNONYMS[name] = 1; });
var SPECIFIC_EXCLUSIONS = C.SPECIFIC_EXCLUSIONS || {};
function resolveCanonicalSynonym(query) {
  var q = (query || "").trim();
  if (!q || SPECIFIC_SYNONYMS[q]) return null;
  return SYNONYM_TO_CANONICAL[q] || null;
}
function isSpecificSynonym(query) {
  return !!SPECIFIC_SYNONYMS[(query || "").trim()];
}
function specificPhraseHits(blob, phrase) {
  blob = blob || "";
  phrase = phrase || "";
  if (!phrase || blob.indexOf(phrase) < 0) return false;
  var stripped = stripPhrases(blob, SPECIFIC_EXCLUSIONS[phrase] || []);
  return stripped.indexOf(phrase) >= 0;
}
function literalCupHit(text, work) {
  text = text || "";
  work = work || "";
  var blob = text + work;
  if (blob.indexOf("杯") < 0) return false;
  if (work.trim() === "尉迟杯" && text.indexOf("杯") < 0) return false;
  if (blob.split("杯珓").join("").indexOf("杯") < 0) return false;
  return true;
}

function resolvePureAuthor(query, authorNames) {
  var q = normalizeAuthorQuery(query);
  if (!q) return null;
  if (AUTHOR_QUERY_MAP[q]) return AUTHOR_QUERY_MAP[q];
  if (authorNames && authorNames[q]) return authorNames[q];
  return null;
}

function authorFieldMatches(entryAuthor, canonical) {
  var a = simplify((entryAuthor || "").trim());
  var b = simplify((canonical || "").trim());
  return !!a && a === b;
}

function compileSocialThemeMap() {
  var out = Object.create(null);
  var pairs = C.SOCIAL_THEME_SYNONYM_PAIRS || [];
  for (var i = 0; i < pairs.length; i++) {
    var key = normalizeAuthorQuery(pairs[i][0]);
    if (key) out[key] = pairs[i][1];
  }
  return out;
}

var SOCIAL_THEME_QUERY_MAP = compileSocialThemeMap();

function resolveSocialTheme(query) {
  var q = normalizeAuthorQuery(query);
  if (!q) return null;
  if (SOCIAL_THEME_QUERY_MAP[q]) return SOCIAL_THEME_QUERY_MAP[q];
  return null;
}

function entryHasThemeTag(entry, tag) {
  if (!tag || !entry) return false;
  var t = simplify((tag || "").trim());
  var tags = entry.tags || [];
  for (var i = 0; i < tags.length; i++) {
    if (simplify((tags[i] || "").trim()) === t) return true;
  }
  return false;
}

function isCjk(ch) {
  if (!ch) return false;
  var c = ch.codePointAt(0);
  return c >= 0x4e00 && c <= 0x9fff;
}

function isPhraseBoundary(ch) {
  if (!ch || /^\s$/.test(ch)) return true;
  if (PUNCT.has(ch) || FUNC_CHARS.has(ch)) return true;
  return !isCjk(ch);
}

function isCompletePhrase(text, phrase) {
  text = text || "";
  phrase = phrase || "";
  if (!phrase || text.indexOf(phrase) < 0) return false;
  if (text === phrase) return true;
  var n = Array.from(phrase).length;
  var tChars = Array.from(text);
  var pChars = Array.from(phrase);
  var start = 0;
  var found = false;
  while (true) {
    var i = tChars.join("").indexOf(pChars.join(""), /* byte? */ start);
    // search by code-point index
    i = indexOfCps(tChars, pChars, cpsIndexFromUtf16(tChars, start));
    if (i < 0) break;
    found = true;
    var before = i > 0 ? tChars[i - 1] : "";
    var after = i + pChars.length < tChars.length ? tChars[i + pChars.length] : "";
    if (isPhraseBoundary(before) && isPhraseBoundary(after)) return true;
    start = cpsToUtf16(tChars, i + 1);
  }
  if (!found) return false;
  var toks = jieba.lcut(text);
  for (var k = 0; k < toks.length; k++) {
    if (toks[k] && toks[k].trim() && toks[k] === phrase) return true;
  }
  return false;
}

function indexOfCps(hay, needle, from) {
  from = from || 0;
  if (!needle.length) return from;
  for (var i = from; i <= hay.length - needle.length; i++) {
    var ok = true;
    for (var j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) { ok = false; break; }
    }
    if (ok) return i;
  }
  return -1;
}

function cpsIndexFromUtf16(tChars, utf16pos) {
  // Convert a UTF-16 index into a code-point index. For start after previous match.
  var pos = 0;
  for (var i = 0; i < tChars.length; i++) {
    if (pos >= utf16pos) return i;
    pos += tChars[i].length;
  }
  return tChars.length;
}

function cpsToUtf16(tChars, cpIndex) {
  var pos = 0;
  for (var i = 0; i < cpIndex && i < tChars.length; i++) pos += tChars[i].length;
  return pos;
}

// Simpler complete-phrase search purely on code points:
function isCompletePhrase(text, phrase) {
  text = text || "";
  phrase = phrase || "";
  if (!phrase) return false;
  var tChars = Array.from(text);
  var pChars = Array.from(phrase);
  if (!pChars.length) return false;
  if (text === phrase) return true;
  var found = false;
  var i = 0;
  while (true) {
    i = indexOfCps(tChars, pChars, i);
    if (i < 0) break;
    found = true;
    var before = i > 0 ? tChars[i - 1] : "";
    var after = i + pChars.length < tChars.length ? tChars[i + pChars.length] : "";
    if (isPhraseBoundary(before) && isPhraseBoundary(after)) return true;
    i += 1;
  }
  if (!found) return false;
  var toks = jieba.lcut(text);
  for (var k = 0; k < toks.length; k++) {
    if (toks[k] && toks[k].trim() === phrase) return true;
  }
  return false;
}

function completePhraseByBoundary(text, phrase) {
  text = text || "";
  phrase = phrase || "";
  if (!phrase) return false;
  var tChars = Array.from(text);
  var pChars = Array.from(phrase);
  if (text === phrase) return true;
  var i = 0;
  while (true) {
    i = indexOfCps(tChars, pChars, i);
    if (i < 0) return false;
    var before = i > 0 ? tChars[i - 1] : "";
    var after = i + pChars.length < tChars.length ? tChars[i + pChars.length] : "";
    if (isPhraseBoundary(before) && isPhraseBoundary(after)) return true;
    i += 1;
  }
}

function titleCore(text) {
  var t = simplify((text || "").trim());
  return t.replace(PAREN_TITLE_RE, "").trim();
}

function titlesExact(query, work) {
  var q = titleCore(query);
  var w = titleCore(work);
  return q.length >= 2 && !!w && q === w;
}

function isOfficialTitlePrefix(query, work) {
  var q = titleCore(query);
  var wFull = simplify((work || "").trim());
  var wCore = titleCore(work);
  if (q.length < 2) return false;
  var titles = [wCore, wFull];
  for (var ti = 0; ti < titles.length; ti++) {
    var title = titles[ti];
    if (title.indexOf(q) !== 0 || title.length <= q.length) continue;
    var rest = title.slice(q.length);
    var first = rest.charAt(0);
    if (PUNCT.has(first) || /^\s$/.test(first) || /^[·•—－（(《]/.test(rest)) return true;
    var cont = C.TITLE_CONTINUATIONS || [];
    for (var ci = 0; ci < cont.length; ci++) {
      if (rest.indexOf(cont[ci]) === 0) return true;
    }
    if (Array.from(rest).length >= 2) {
      var tokens = jieba.lcut(title).filter(function (t) { return t && t.trim(); });
      if (!(tokens.length === 1 && tokens[0] === title)) return true;
    }
  }
  return false;
}

function titleMatch(query, work) {
  var qRaw = simplify((query || "").trim());
  var wRaw = simplify((work || "").trim());
  if (qRaw.length < 2 || !wRaw) return 0.0;
  if (titlesExact(qRaw, wRaw)) return 1.0;
  if (isOfficialTitlePrefix(qRaw, wRaw)) return 0.5;
  var qCore = titleCore(qRaw);
  var wCore = titleCore(wRaw);
  if (completePhraseByBoundary(wRaw, qRaw) || completePhraseByBoundary(wCore, qCore)) return 0.5;
  if (completePhraseByBoundary(qRaw, wRaw) || completePhraseByBoundary(qCore, wCore)) return 0.5;
  var qToks = jieba.lcut(qRaw).filter(function (t) { return t && t.trim(); });
  var wToks = jieba.lcut(wRaw).filter(function (t) { return t && t.trim(); });
  if (wToks.indexOf(qRaw) >= 0 || wToks.indexOf(qCore) >= 0) return 0.5;
  if (qToks.indexOf(wRaw) >= 0 || qToks.indexOf(wCore) >= 0) return 0.4;
  return 0.0;
}

var KEEP_UNIGRAMS = new Set(C.KEEP_UNIGRAMS || []);
var NEGATION_PREFIXES = C.NEGATION_PREFIXES || [];
var RECALL_WORDS = C.RECALL_WORDS || [];
var RECALL_HUAI_GU_CUES = C.RECALL_HUAI_GU_CUES || [];
var SCENIC_BEAUTY_TAGS = new Set(C.SCENIC_BEAUTY_TAGS || []);
var SCENIC_NON_BEAUTY_TAGS = new Set(C.SCENIC_NON_BEAUTY_TAGS || []);
var INTENT_TAG_BUNDLES = (C.INTENT_TAG_BUNDLES || []).map(function (b) { return new Set(b); });

var QUERY_EXCLUSION_PHRASES = (function () {
  var seen = {};
  var out = [];
  function add(p) {
    if (p && !seen[p]) { seen[p] = true; out.push(p); }
  }
  (C.KINSHIP_EXCLUSIONS || []).forEach(add);
  (C.IMAGE_FAMILIES || []).forEach(function (fam) {
    (fam.exclusions || []).forEach(add);
  });
  out.sort(function (a, b) { return b.length - a.length; });
  return out;
})();

function intentQueryBlob(query, word) {
  var phrases = [];
  (C.IMAGE_FAMILIES || []).forEach(function (fam) {
    var hit = (fam.query_terms || []).indexOf(word) >= 0
      || (fam.exact_tags || []).indexOf(word) >= 0
      || (fam.lexical || []).indexOf(word) >= 0;
    if (hit) phrases = phrases.concat(fam.exclusions || []);
  });
  return phrases.length ? stripPhrases(query, phrases) : query;
}

function filterExclusionShardTokens(query, tokens) {
  query = query || "";
  if (!query) return tokens.slice();
  var spans = [];
  for (var p = 0; p < QUERY_EXCLUSION_PHRASES.length; p++) {
    var phrase = QUERY_EXCLUSION_PHRASES[p];
    if (!phrase || query.indexOf(phrase) < 0) continue;
    var start = 0;
    while (true) {
      var i = query.indexOf(phrase, start);
      if (i < 0) break;
      spans.push({ s: i, e: i + phrase.length, phrase: phrase });
      start = i + 1;
    }
  }
  if (!spans.length) return tokens.slice();
  function insideLonger(start, end, word) {
    for (var k = 0; k < spans.length; k++) {
      if (spans[k].s <= start && end <= spans[k].e && spans[k].phrase.length > word.length) return true;
    }
    return false;
  }
  var out = [];
  function push(tok) { if (out.indexOf(tok) < 0) out.push(tok); }
  for (var ti = 0; ti < tokens.length; ti++) {
    var tok = tokens[ti];
    if (!tok) continue;
    if (query.indexOf(tok) < 0) { push(tok); continue; }
    var start = 0, keep = false;
    while (true) {
      var i = query.indexOf(tok, start);
      if (i < 0) break;
      if (!insideLonger(i, i + tok.length, tok)) { keep = true; break; }
      start = i + 1;
    }
    if (keep) push(tok);
  }
  var seenP = {};
  for (var s = 0; s < spans.length; s++) {
    var phrase = spans[s].phrase;
    if (seenP[phrase]) continue;
    seenP[phrase] = true;
    start = 0;
    keep = false;
    while (true) {
      i = query.indexOf(phrase, start);
      if (i < 0) break;
      if (!insideLonger(i, i + phrase.length, phrase)) { keep = true; break; }
      start = i + 1;
    }
    if (keep) push(phrase);
  }
  return out;
}

function isExclusionPhrase(term) {
  return QUERY_EXCLUSION_PHRASES.indexOf(term) >= 0;
}

function keepToken(tok, keepImageUnigrams) {
  if (!tok || PUNCT.has(tok) || STOPWORDS.has(tok)) return false;
  var chars = Array.from(tok);
  var allCjk = chars.every(function (ch) { return isCjk(ch); });
  if (allCjk && chars.length < 2) {
    if (!(keepImageUnigrams && KEEP_UNIGRAMS.has(tok))) return false;
  }
  return true;
}

function occurrenceIsNegated(text, start) {
  var before = text.slice(0, start);
  for (var i = 0; i < NEGATION_PREFIXES.length; i++) {
    if (before.endsWith(NEGATION_PREFIXES[i])) return true;
  }
  return false;
}

function hasUnnegatedMention(text, term) {
  text = text || "";
  term = term || "";
  if (!term || text.indexOf(term) < 0) return false;
  var start = 0;
  while (true) {
    var i = text.indexOf(term, start);
    if (i < 0) return false;
    if (!occurrenceIsNegated(text, i)) return true;
    start = i + 1;
  }
}

function termUsableInEntry(entry, term) {
  var blob = (entry.text || "") + (entry.work || "");
  if (blob.indexOf(term) < 0) return true;
  return hasUnnegatedMention(blob, term);
}

function bundledIntentOverlap(tags, intentTags) {
  if (!tags || !tags.size || !intentTags || !intentTags.size) return 0.0;
  var intent = new Set(intentTags);
  var overlap = 0.0;
  for (var i = 0; i < INTENT_TAG_BUNDLES.length; i++) {
    var bundle = INTENT_TAG_BUNDLES[i];
    var intentHit = false, tagHit = false;
    bundle.forEach(function (x) {
      if (intent.has(x)) intentHit = true;
      if (tags.has(x)) tagHit = true;
    });
    if (intentHit) {
      if (tagHit) overlap += 1.0;
      bundle.forEach(function (x) { intent.delete(x); });
    }
  }
  if (intent.size === 0) return overlap;
  var specific = new Set();
  intent.forEach(function (t) { if (!GENERIC_EMOTION_TAGS.has(t)) specific.add(t); });
  if (specific.size) {
    var genericHit = 0;
    tags.forEach(function (t) {
      if (intent.has(t) && GENERIC_EMOTION_TAGS.has(t)) genericHit++;
    });
    overlap += intersectSize(tags, specific) + C.GENERIC_TAG_WEIGHT * genericHit;
  } else {
    var any = false;
    tags.forEach(function (t) { if (intent.has(t)) any = true; });
    if (any) overlap += 1.0;
  }
  return overlap;
}

function tokenize(text, keepImageUnigrams) {
  text = (text || "").trim();
  if (!text) return [];
  keepImageUnigrams = !!keepImageUnigrams;
  var tokens = [];
  var cut = jieba.lcut(text);
  for (var i = 0; i < cut.length; i++) {
    var t = cut[i].trim();
    if (keepToken(t, keepImageUnigrams)) tokens.push(t);
  }
  var m;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(text))) {
    if (keepToken(m[0], keepImageUnigrams)) tokens.push(m[0]);
  }
  var chars = Array.from(text).filter(function (ch) { return isCjk(ch); });
  for (var j = 0; j < chars.length - 1; j++) {
    var gram = chars[j] + chars[j + 1];
    if (FUNC_CHARS.has(chars[j]) || FUNC_CHARS.has(chars[j + 1])) continue;
    if (keepToken(gram, keepImageUnigrams)) tokens.push(gram);
  }
  return tokens;
}

function extractIntentTags(query) {
  var intent = new Set();
  if (!query) return intent;
  var items = Object.keys(C.INTENT_SYNONYMS).sort(function (a, b) { return b.length - a.length; });
  for (var i = 0; i < items.length; i++) {
    var word = items[i];
    if (!word) continue;
    var blob = intentQueryBlob(query, word);
    var hit = word.length === 1 ? isCompletePhrase(blob, word) : blob.indexOf(word) >= 0;
    if (hit) {
      var mapped = C.INTENT_SYNONYMS[word];
      for (var j = 0; j < mapped.length; j++) intent.add(mapped[j]);
    }
  }
  var sad = ["感伤", "伤感", "哀伤", "忧伤"];
  var hasSad = sad.some(function (w) { return query.indexOf(w) >= 0; });
  if (hasSad) {
    if (query.indexOf("春") >= 0) { intent.add("伤春"); intent.add("惜春"); }
    if (query.indexOf("秋") >= 0) intent.add("悲秋");
  }
  if (query.indexOf("春") >= 0) {
    var late = ["将尽", "将晚", "欲晚", "暮春", "春暮", "春残", "残春", "春逝", "晚春"];
    if (late.some(function (w) { return query.indexOf(w) >= 0; })) {
      intent.add("伤春"); intent.add("惜春");
    }
  }
  var recall = RECALL_WORDS.some(function (w) { return query.indexOf(w) >= 0; });
  if (recall && RECALL_HUAI_GU_CUES.some(function (cue) { return query.indexOf(cue) >= 0; })) {
    intent.add("怀古");
  }
  return intent;
}

function themeClustersFromTags(tags) {
  var found = new Set();
  var names = Object.keys(C.THEME_CLUSTERS);
  for (var i = 0; i < names.length; i++) {
    var ctags = C.THEME_CLUSTERS[names[i]];
    for (var j = 0; j < ctags.length; j++) {
      if (tags.has(ctags[j])) { found.add(names[i]); break; }
    }
  }
  return found;
}

function themeClustersFromText(text, work) {
  var blob = (text || "") + " " + (work || "");
  var found = new Set();
  var names = Object.keys(C.THEME_TEXT_CUES);
  for (var i = 0; i < names.length; i++) {
    var cues = C.THEME_TEXT_CUES[names[i]];
    for (var j = 0; j < cues.length; j++) {
      if (blob.indexOf(cues[j]) >= 0) { found.add(names[i]); break; }
    }
  }
  return found;
}

function primaryThemeClusters(intentTags) {
  var specific = new Set();
  intentTags.forEach(function (t) { if (!GENERIC_EMOTION_TAGS.has(t)) specific.add(t); });
  return themeClustersFromTags(specific);
}

function stripPhrases(text, phrases) {
  var out = text || "";
  var list = (phrases || []).slice().sort(function (a, b) { return b.length - a.length; });
  for (var i = 0; i < list.length; i++) {
    if (list[i] && out.indexOf(list[i]) >= 0) out = out.split(list[i]).join(" ");
  }
  return out;
}

function stripExclusions(text) {
  return stripPhrases(text, C.KINSHIP_EXCLUSIONS);
}

var PERSON_TITLE_RE = null;
function personTitleRe() {
  if (PERSON_TITLE_RE) return PERSON_TITLE_RE;
  var alt = (C.PERSON_TITLE_SUFFIXES || []).map(function (s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("|");
  PERSON_TITLE_RE = new RegExp("[一-鿿]{1,3}(?:" + alt + ")", "g");
  return PERSON_TITLE_RE;
}

function stripTitlePersonNames(work) {
  if (!work) return "";
  return work.replace(personTitleRe(), " ");
}

function foilPhrasesFor(family) {
  var names = [];
  var seen = Object.create(null);
  var groups = [family.cues, family.bare_chars, family.exact_tags, family.query_terms];
  for (var g = 0; g < groups.length; g++) {
    var arr = groups[g] || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && !seen[arr[i]]) { seen[arr[i]] = 1; names.push(arr[i]); }
    }
  }
  var phrases = [];
  for (var n = 0; n < names.length; n++) {
    for (var t = 0; t < C.FOIL_TEMPLATES.length; t++) {
      phrases.push(C.FOIL_TEMPLATES[t].split("{x}").join(names[n]));
    }
  }
  return phrases;
}

var IMAGE_BY_NAME = {};
(C.IMAGE_FAMILIES || []).forEach(function (fam) { IMAGE_BY_NAME[fam.name] = fam; });

function imagesOfQuery(query) {
  var q = (query || "").trim();
  if (!q) return new Set();
  var matched = new Set();
  var terms = [];
  for (var i = 0; i < C.IMAGE_FAMILIES.length; i++) {
    var fam = C.IMAGE_FAMILIES[i];
    for (var j = 0; j < (fam.query_terms || []).length; j++) {
      terms.push([fam.query_terms[j], fam.name, fam]);
    }
  }
  terms.sort(function (a, b) { return b[0].length - a[0].length; });
  var remaining = {};
  for (i = 0; i < C.IMAGE_FAMILIES.length; i++) {
    remaining[C.IMAGE_FAMILIES[i].name] = stripPhrases(q, C.IMAGE_FAMILIES[i].exclusions || []);
  }
  for (i = 0; i < terms.length; i++) {
    var word = terms[i][0], name = terms[i][1];
    var blob = remaining[name];
    if (word && blob.indexOf(word) >= 0) {
      // 山水/溪等单字须成词，避免「西湖」被当成「湖」、「西溪」误拆；莲/梅等仍用包含匹配。
      var strictUnigrams = ({ landscape: { "江":1, "河":1, "湖":1 }, mountain: { "山":1 }, stream: { "溪":1 }, sea: { "海":1 } })[name];
      if (strictUnigrams && strictUnigrams[word] && !isCompletePhrase(blob, word)) {
        continue;
      }
      matched.add(name);
      remaining[name] = blob.split(word).join(" ");
    }
  }
  var out = new Set();
  matched.forEach(function (name) {
    var parent = IMAGE_BY_NAME[name] && IMAGE_BY_NAME[name].parent;
    if (!parent || !matched.has(parent)) out.add(name);
  });
  // Python: return matched - parents, where parents are parents of matched names
  // actually: parents = { parent for name in matched if parent }
  // return matched - parents
  var parents = new Set();
  matched.forEach(function (name) {
    var p = IMAGE_BY_NAME[name] && IMAGE_BY_NAME[name].parent;
    if (p) parents.add(p);
  });
  out = new Set();
  matched.forEach(function (name) { if (!parents.has(name)) out.add(name); });
  return out;
}

function splitClauses(text) {
  return (text || "").split(/[，。！？、；：,.!?;:\n/]/).filter(function (c) { return c.trim(); });
}

function nightRainInText(text) {
  var blob = text || "";
  var cues = ["夜雨", "雨夜", "夜来风雨", "夜来雨", "夜半雨", "夜深雨", "深夜雨"];
  for (var i = 0; i < cues.length; i++) if (blob.indexOf(cues[i]) >= 0) return true;
  var clauses = splitClauses(blob);
  var nights = ["夜", "晚来", "入夜", "夜入"];
  for (var c = 0; c < clauses.length; c++) {
    if (clauses[c].indexOf("雨") < 0) continue;
    for (var n = 0; n < nights.length; n++) if (clauses[c].indexOf(nights[n]) >= 0) return true;
  }
  return false;
}

function familyHasText(blob, family) {
  if (family.name === "night_rain") return nightRainInText(blob);
  var cues = family.cues || [];
  for (var i = 0; i < cues.length; i++) if (cues[i] && blob.indexOf(cues[i]) >= 0) return true;
  var leftover = blob;
  var sorted = cues.slice().sort(function (a, b) { return b.length - a.length; });
  for (i = 0; i < sorted.length; i++) if (sorted[i]) leftover = leftover.split(sorted[i]).join(" ");
  var bare = family.bare_chars || [];
  for (i = 0; i < bare.length; i++) if (bare[i] && leftover.indexOf(bare[i]) >= 0) return true;
  return false;
}

function classifyEntryImages(entry) {
  var tags = new Set(entry.tags || []);
  var work = stripTitlePersonNames(entry.work || "");
  var body = [entry.text, work].filter(Boolean).join(" ");
  var status = {};
  for (var i = 0; i < C.IMAGE_FAMILIES.length; i++) {
    var fam = C.IMAGE_FAMILIES[i];
    var blobRaw = body;
    var blob = stripPhrases(body, fam.exclusions || []);
    var allusionOnly = fam.name === "crane" && !familyHasText(blob, fam) && (blobRaw.indexOf("怅别后华表") >= 0 || blobRaw.indexOf("那回双鹤") >= 0);
    var blobBeforeFoil = blob;
    blob = stripPhrases(blob, foilPhrasesFor(fam));
    var hasText = familyHasText(blob, fam);
    var onlyFoil = !hasText && familyHasText(blobBeforeFoil, fam);
    if (hasText && fam.name === "wine") {
      var textOnly = stripPhrases(stripPhrases(entry.text || "", fam.exclusions || []), foilPhrasesFor(fam));
      if (!familyHasText(textOnly, fam)) hasText = false;
    }
    // 「饮酒」标签走 exact_tags→tag_only；不在此改 exact，以免 lexical 灌入文档拖垮「木兰」
    if (!hasText && fam.scenic_words && fam.scenic_words.length && setIntersect(tags, fam.exact_tags) && !onlyFoil) {
      var textBlob = stripPhrases(stripPhrases(entry.text || "", fam.exclusions || []), foilPhrasesFor(fam));
      for (var s = 0; s < fam.scenic_words.length; s++) {
        if (textBlob.indexOf(fam.scenic_words[s]) >= 0) { hasText = true; break; }
      }
    }
    var hasTag = setIntersect(tags, fam.exact_tags);
    if (hasText) status[fam.name] = "exact";
    else if (hasTag && !onlyFoil && !allusionOnly) {
      // 日落与夕阳已分族：正式专名标签须可检索，不能因正文只写其中一族而丢掉另一族标签。
      if (fam.name === "sunset" || fam.name === "sundown") status[fam.name] = "exact";
      else status[fam.name] = "tag_only";
    }
    else if (setIntersect(tags, fam.parent_tags)) status[fam.name] = "parent";
  }
  return status;
}

function setIntersect(aSet, arr) {
  arr = arr || [];
  for (var i = 0; i < arr.length; i++) if (aSet.has(arr[i])) return true;
  return false;
}

function rolesFromMarkers(text, table) {
  var roles = new Set();
  var remaining = stripExclusions(text);
  if (!remaining) return roles;
  var markers = [];
  var keys = Object.keys(table);
  for (var i = 0; i < keys.length; i++) {
    var words = table[keys[i]];
    for (var j = 0; j < words.length; j++) markers.push([words[j], keys[i]]);
  }
  markers.sort(function (a, b) { return b[0].length - a[0].length; });
  for (i = 0; i < markers.length; i++) {
    var word = markers[i][0], role = markers[i][1];
    if (word && isCompletePhrase(remaining, word)) {
      roles.add(role);
      remaining = remaining.split(word).join(" ");
    }
  }
  return roles;
}

var QUERY_NIANG_FALSE = /(新娘|姑娘|娘子|大娘|秋娘|萧娘|公孙大娘|十二娘|(?<!感)谢娘)/g;

function kinshipRolesOfQuery(query) {
  var q = (query || "").trim();
  if (!q) return new Set();
  var roles = rolesFromMarkers(q, C.QUERY_KINSHIP);
  var leftover = q;
  var markers = [];
  var keys = Object.keys(C.QUERY_KINSHIP);
  for (var i = 0; i < keys.length; i++) {
    var words = C.QUERY_KINSHIP[keys[i]];
    for (var j = 0; j < words.length; j++) markers.push([words[j], keys[i]]);
  }
  markers.sort(function (a, b) { return b[0].length - a[0].length; });
  for (i = 0; i < markers.length; i++) leftover = leftover.split(markers[i][0]).join(" ");
  if (!roles.has("mother") && QUERY_NIANG_FALSE[Symbol.replace] ? leftover.replace(QUERY_NIANG_FALSE, " ").indexOf("娘") >= 0 : leftover.replace(QUERY_NIANG_FALSE, " ").indexOf("娘") >= 0) {
    roles.add("mother");
  }
  if (leftover.indexOf("爸") >= 0) roles.add("father");
  if (leftover.indexOf("爹") >= 0) roles.add("father");
  if (!roles.has("sister") && leftover.indexOf("妹") >= 0) roles.add("sister");
  if (!roles.has("wife") && leftover.indexOf("妻") >= 0) roles.add("wife");
  return roles;
}

function kinshipRolesOfEntry(entry) {
  var tags = (entry.tags || []).join(" ");
  var blob = [entry.work, entry.text, tags].filter(Boolean).join(" ");
  var roles = rolesFromMarkers(blob, C.ITEM_KINSHIP);
  var work = entry.work || "";
  for (var i = 0; i < C.TITLE_KINSHIP.length; i++) {
    var title = C.TITLE_KINSHIP[i][0], role = C.TITLE_KINSHIP[i][1];
    if (title && work.indexOf(title) >= 0) roles.add(role);
  }
  return roles;
}

function kinshipAffinity(queryRoles, itemRoles, entry) {
  if (!queryRoles || queryRoles.size === 0) return "none";
  var hit = false;
  queryRoles.forEach(function (r) { if (itemRoles.has(r)) hit = true; });
  if (hit) return "exact";
  if (queryRoles.has("parents") && (itemRoles.has("mother") || itemRoles.has("father") || itemRoles.has("parents"))) return "exact";
  var onlyParents = itemRoles.size > 0;
  itemRoles.forEach(function (r) { if (r !== "parents") onlyParents = false; });
  if (onlyParents && itemRoles.size && (queryRoles.has("mother") || queryRoles.has("father") || queryRoles.has("parents"))) return "generic";
  if (itemRoles.size) return "other";
  if ((entry.tags || []).indexOf("亲情") >= 0) return "generic";
  return "none";
}

function applyKinship(score, affinity) {
  if (affinity === "exact") return score + 0.30;
  if (affinity === "generic") return score * 0.60;
  if (affinity === "other") return score * 0.30;
  return score * 0.72;
}

function imageAffinity(queryImages, status) {
  if (!queryImages || queryImages.size === 0) return "none";
  var ranks = new Set();
  queryImages.forEach(function (name) { ranks.add(status[name] || "none"); });
  var labels = ["exact", "tag_only", "parent"];
  for (var i = 0; i < labels.length; i++) if (ranks.has(labels[i])) return labels[i];
  return "none";
}

function sameSetPeerTerms(query) {
  var q = (query || "").trim();
  if (!q) return [];
  var groups = C.SYNONYM_GROUPS || [];
  for (var i = 0; i < groups.length; i++) {
    var g = groups[i];
    var terms = g.terms || [];
    var tags = g.tags || [];
    if (g.name === "friend" && terms.indexOf(q) >= 0) return terms.slice();
    if (g.name === "joy" && (terms.indexOf(q) >= 0 || q === "喜悦")) {
      var out = [];
      var seen = {};
      for (var j = 0; j < terms.length; j++) { if (!seen[terms[j]]) { seen[terms[j]] = 1; out.push(terms[j]); } }
      if (!seen["喜悦"]) out.push("喜悦");
      return out;
    }
    if (g.name === "homesickness" && terms.indexOf(q) >= 0) return terms.slice();
  }
  return [];
}

function sameSetPeerQueries(query) {
  var q = (query || "").trim();
  var terms = sameSetPeerTerms(q);
  var peers = [];
  for (var i = 0; i < terms.length; i++) if (terms[i] !== q) peers.push(terms[i]);
  return peers;
}

function sameSetPeerQuery(query) {
  var peers = sameSetPeerQueries(query);
  return peers.length ? peers[0] : null;
}

function mergeSameSetResults(kept, peerKept, primaryPool) {
  var have = {};
  var i;
  for (i = 0; i < kept.length; i++) have[kept[i].entry.id] = true;
  var byPrimary = {};
  for (i = 0; i < (primaryPool || []).length; i++) byPrimary[primaryPool[i].entry.id] = primaryPool[i];
  var extra = [];
  for (i = 0; i < (peerKept || []).length; i++) {
    var cand = peerKept[i];
    if (have[cand.entry.id]) continue;
    extra.push(byPrimary[cand.entry.id] || cand);
    have[cand.entry.id] = true;
  }
  if (!extra.length) return kept;
  return kept.concat(extra).sort(function (a, b) { return b.score - a.score; });
}

function qualifyWithPeers(retriever, query, pool, limit) {
  var kept = qualify(pool, limit);
  if (!retriever) return kept;
  var n = (retriever.entries || []).length;
  var peers = sameSetPeerQueries(query);
  for (var i = 0; i < peers.length; i++) {
    var peerPool = retriever.search(peers[i], Math.max(n, 40));
    var peerKept = qualify(peerPool, limit);
    kept = mergeSameSetResults(kept, peerKept, pool);
  }
  return kept;
}

function officialTagHit(query, queryImages, tags) {
  var tagSet = tags instanceof Set ? tags : new Set(tags || []);
  var q = (query || "").trim();
  if (q && tagSet.has(q)) return true;
  var groups = C.SYNONYM_GROUPS || [];
  var i, j;
  for (i = 0; i < groups.length; i++) {
    var terms = groups[i].terms || [];
    if (terms.indexOf(q) >= 0) {
      for (j = 0; j < terms.length; j++) if (tagSet.has(terms[j])) return true;
    }
  }
  var it = queryImages instanceof Set ? Array.from(queryImages) : (queryImages || []);
  for (i = 0; i < it.length; i++) {
    var name = it[i];
    if (name !== "sunset" && name !== "sundown") continue;
    var fam = null;
    for (j = 0; j < C.IMAGE_FAMILIES.length; j++) {
      if (C.IMAGE_FAMILIES[j].name === name) { fam = C.IMAGE_FAMILIES[j]; break; }
    }
    if (fam && setIntersect(tagSet, fam.exact_tags || [])) return true;
  }
  return false;
}

function applyImage(score, affinity) {
  if (affinity === "exact") return score + C.IMAGE_EXACT_BONUS;
  if (affinity === "tag_only") return score * C.IMAGE_TAG_ONLY_WEIGHT;
  if (affinity === "parent") return score * C.IMAGE_PARENT_WEIGHT;
  return score * C.IMAGE_NONE_WEIGHT;
}

function imageLexical(queryImages) {
  var extra = [];
  var seen = Object.create(null);
  queryImages.forEach(function (name) {
    var fam = IMAGE_BY_NAME[name];
    if (!fam) return;
    var words = [].concat(fam.lexical || [], fam.exact_tags || [], fam.query_terms || []);
    for (var i = 0; i < words.length; i++) {
      if (words[i] && !seen[words[i]]) { seen[words[i]] = 1; extra.push(words[i]); }
    }
  });
  return extra;
}

function imageTokensForStatus(status) {
  var extra = [];
  var seen = Object.create(null);
  var names = Object.keys(status);
  for (var i = 0; i < names.length; i++) {
    if (status[names[i]] !== "exact") continue;
    var fam = IMAGE_BY_NAME[names[i]];
    var words = (fam && fam.lexical) || [];
    for (var j = 0; j < words.length; j++) {
      if (words[j] && !seen[words[j]]) { seen[words[j]] = 1; extra.push(words[j]); }
    }
  }
  return extra;
}

function imageTagOverlap(queryImages, tags, status) {
  if (!queryImages || queryImages.size === 0) return 0.0;
  var overlap = 0.0;
  queryImages.forEach(function (name) {
    var fam = IMAGE_BY_NAME[name];
    if (!fam) return;
    var label = status[name] || "none";
    if (label === "exact") overlap += 1.0;
    else if (label === "tag_only") overlap += 0.70;
    else if (label === "parent" || setIntersect(tags, fam.parent_tags)) overlap += C.IMAGE_PARENT_TAG_WEIGHT;
  });
  return overlap;
}

function imageTitleScore(query, work, queryImages) {
  var base = titleMatch(query, work);
  if (base <= 0 || !queryImages || queryImages.size === 0) return base;
  var names = Array.from(queryImages);
  for (var i = 0; i < names.length; i++) {
    var fam = IMAGE_BY_NAME[names[i]];
    if (!fam || !fam.exclusions || !fam.exclusions.length) continue;
    if (titleMatch(stripPhrases(query, fam.exclusions), stripPhrases(work, fam.exclusions)) <= 0) return 0.0;
  }
  return base;
}

function lexicalText(entry) {
  var tags = (entry.tags || []).join(" ");
  return [entry.text, entry.work, entry.author, tags].filter(Boolean).join(" ");
}

function counter(arr) {
  var c = Object.create(null);
  for (var i = 0; i < arr.length; i++) c[arr[i]] = (c[arr[i]] || 0) + 1;
  return c;
}

function setFrom(arr) {
  var s = new Set();
  for (var i = 0; i < arr.length; i++) s.add(arr[i]);
  return s;
}

function intersectSize(a, b) {
  var n = 0;
  a.forEach(function (x) { if (b.has(x)) n++; });
  return n;
}

function Retriever(entries) {
  this.entries = entries || [];
  this._built = false;
}

Retriever.prototype._build = function () {
  jieba.initialize();
  var entries = this.entries;
  var imageStatus = [];
  var docs = [];
  var i, j;
  for (i = 0; i < entries.length; i++) {
    var st = classifyEntryImages(entries[i]);
    imageStatus.push(st);
    var tokens = tokenize(lexicalText(entries[i]));
    var extra = imageTokensForStatus(st);
    for (j = 0; j < extra.length; j++) tokens.push(extra[j]);
    docs.push(tokens);
  }
  this._image_status = imageStatus;
  this._doc_tokens = docs;
  var df = Object.create(null);
  for (i = 0; i < docs.length; i++) {
    var seen = Object.create(null);
    var toks = docs[i];
    for (j = 0; j < toks.length; j++) {
      if (!seen[toks[j]]) { seen[toks[j]] = 1; df[toks[j]] = (df[toks[j]] || 0) + 1; }
    }
  }
  var n = Math.max(docs.length, 1);
  var idf = Object.create(null);
  var terms = Object.keys(df);
  for (i = 0; i < terms.length; i++) {
    var dfi = df[terms[i]];
    idf[terms[i]] = Math.log((n - dfi + 0.5) / (dfi + 0.5) + 1.0);
  }
  this._idf = idf;
  var totalLen = 0;
  for (i = 0; i < docs.length; i++) totalLen += docs[i].length;
  this._avgdl = docs.length ? totalLen / n : 1.0;
  var tfidf = [];
  var norms = [];
  for (i = 0; i < docs.length; i++) {
    var counts = counter(docs[i]);
    var length = Math.max(docs[i].length, 1);
    var vec = Object.create(null);
    var keys = Object.keys(counts);
    var normSq = 0;
    for (j = 0; j < keys.length; j++) {
      var val = (counts[keys[j]] / length) * (idf[keys[j]] || 0);
      vec[keys[j]] = val;
      normSq += val * val;
    }
    tfidf.push(vec);
    norms.push(Math.sqrt(normSq) || 1.0);
  }
  this._tfidf = tfidf;
  this._doc_norm = norms;
  var tagIndex = [];
  var localRoles = [];
  for (i = 0; i < entries.length; i++) {
    tagIndex.push(setFrom(entries[i].tags || []));
    localRoles.push(kinshipRolesOfEntry(entries[i]));
  }
  var workRoles = Object.create(null);
  for (i = 0; i < entries.length; i++) {
    if (entries[i].work) {
      if (!workRoles[entries[i].work]) workRoles[entries[i].work] = new Set();
      localRoles[i].forEach(function (r) { workRoles[entries[i].work].add(r); }.bind(this));
    }
  }
  var merged = [];
  for (i = 0; i < entries.length; i++) {
    var combined = new Set(localRoles[i]);
    if (entries[i].work && workRoles[entries[i].work]) {
      workRoles[entries[i].work].forEach(function (r) { combined.add(r); });
    }
    merged.push(combined);
  }
  this._tag_index = tagIndex;
  this._kinship_index = merged;
  this._tag_themes = [];
  this._text_themes = [];
  this._item_themes = [];
  for (i = 0; i < entries.length; i++) {
    var tt = themeClustersFromTags(tagIndex[i]);
    var xt = themeClustersFromText(entries[i].text, entries[i].work);
    this._tag_themes.push(tt);
    this._text_themes.push(xt);
    var both = new Set(tt);
    xt.forEach(function (x) { both.add(x); });
    this._item_themes.push(both);
  }
  var authorNames = Object.create(null);
  for (i = 0; i < entries.length; i++) {
    var auth = (entries[i].author || "").trim();
    if (!auth) continue;
    var key = simplify(auth);
    if (key && !authorNames[key]) authorNames[key] = auth;
  }
  this._author_names = authorNames;
  this._built = true;
};

Retriever.prototype.search = function (query, limit) {
  if (!this._built) this._build();
  var rawQuery = (query || "").trim();
  query = prepareQuery(query);
  if (!query || !this.entries.length) return [];
  var pureAuthor = resolvePureAuthor(rawQuery, this._author_names) || resolvePureAuthor(query, this._author_names);
  var pureTheme = pureAuthor ? null : (resolveSocialTheme(rawQuery) || resolveSocialTheme(query));
  var specificPhrase = isSpecificSynonym(rawQuery) ? rawQuery : null;
  if (specificPhrase) { pureAuthor = null; pureTheme = null; }
  if (pureAuthor) { query = prepareQuery(pureAuthor); specificPhrase = null; }
  else if (pureTheme) { query = prepareQuery(pureTheme); specificPhrase = null; }
  else if (specificPhrase) { query = prepareQuery(specificPhrase); }
  else {
    var canonSyn = resolveCanonicalSynonym(rawQuery);
    if (canonSyn) query = prepareQuery(canonSyn);
  }
  var qTokens = filterExclusionShardTokens(query, tokenize(query, true));
  var intentTags = extractIntentTags(query);
  var queryRoles = kinshipRolesOfQuery(query);
  var queryImages = specificPhrase ? new Set() : imagesOfQuery(query);
  // 单字「杯」歧义大，同义表注明不映射到酒：整查询为「杯」时不按酒族扩召回。
  var bareCup = rawQuery.trim() === "杯" && !specificPhrase;
  if (bareCup) queryImages.delete("wine");
  if (intentTags.size) {
    intentTags.forEach(function (t) { if (qTokens.indexOf(t) < 0) qTokens.push(t); });
  }
  if (queryRoles.size) {
    queryRoles.forEach(function (role) {
      var extra = C.KINSHIP_LEXICAL[role] || [];
      for (var i = 0; i < extra.length; i++) if (qTokens.indexOf(extra[i]) < 0) qTokens.push(extra[i]);
    });
  }
  if (queryImages.size) {
    var extraImg = imageLexical(queryImages);
    for (var ei = 0; ei < extraImg.length; ei++) if (qTokens.indexOf(extraImg[ei]) < 0) qTokens.push(extraImg[ei]);
  }
  if (!qTokens.length && !intentTags.size && !queryImages.size) return [];

  var qCounts = counter(qTokens);
  var qVec = Object.create(null);
  var qKeys = Object.keys(qCounts);
  var nEntries = Math.max(this.entries.length, 1);
  var rareIdf = Math.log((nEntries - 1 + 0.5) / (1 + 0.5) + 1.0);
  var qNormSq = 0;
  for (var i = 0; i < qKeys.length; i++) {
    var idf0 = this._idf[qKeys[i]] || 0;
    if (idf0 <= 0 && isExclusionPhrase(qKeys[i])) idf0 = rareIdf;
    var qv = (qCounts[qKeys[i]] / Math.max(qTokens.length, 1)) * idf0;
    qVec[qKeys[i]] = qv;
    qNormSq += qv * qv;
  }
  var qNorm = Math.sqrt(qNormSq) || 1.0;
  var k1 = 1.5, b = 0.75;
  var lexicalRaw = [];
  var semanticRaw = [];
  var tagRaw = [];
  var nDocs = this._doc_tokens.length;
  for (i = 0; i < nDocs; i++) {
    var tokens = this._doc_tokens[i];
    var dl = Math.max(tokens.length, 1);
    var tf = counter(tokens);
    var entryForLex = this.entries[i];
    var bm = 0.0;
    for (var qi = 0; qi < qKeys.length; qi++) {
      var term = qKeys[qi];
      var freq = tf[term] || 0;
      if (freq <= 0 && isExclusionPhrase(term) && ((entryForLex.text || "").indexOf(term) >= 0 || (entryForLex.work || "").indexOf(term) >= 0)) {
        freq = 1;
      }
      if (freq <= 0) continue;
      if (!termUsableInEntry(entryForLex, term)) continue;
      var idf = this._idf[term] || 0.0;
      if (idf <= 0 && isExclusionPhrase(term)) idf = rareIdf;
      if (idf <= 0) continue;
      var denom = freq + k1 * (1 - b + b * dl / Math.max(this._avgdl, 1e-6));
      bm += idf * freq * (k1 + 1) / denom * qCounts[term];
    }
    lexicalRaw.push(bm);
    var dot = 0.0;
    var docVec = this._tfidf[i];
    for (qi = 0; qi < qKeys.length; qi++) {
      term = qKeys[qi];
      if (docVec[term] && termUsableInEntry(entryForLex, term)) dot += qVec[term] * docVec[term];
      else if (
        qVec[term]
        && !docVec[term]
        && isExclusionPhrase(term)
        && ((entryForLex.text || "").indexOf(term) >= 0 || (entryForLex.work || "").indexOf(term) >= 0)
        && termUsableInEntry(entryForLex, term)
      ) {
        dot += qVec[term] * ((1 / dl) * rareIdf);
      }
    }
    semanticRaw.push(dot / (qNorm * this._doc_norm[i]));

    var tags = this._tag_index[i];
    var overlap = 0.0;
    if (tags.size && intentTags.size) {
      overlap = bundledIntentOverlap(tags, intentTags);
    } else if (tags.size) {
      var ov = 0;
      tags.forEach(function (tag) { if (isCompletePhrase(query, tag)) ov += 1.0; });
      overlap = ov;
    }
    var qPrimaryForOverlap = intentTags.size ? primaryThemeClusters(intentTags) : new Set();
    if (intersectSize(qPrimaryForOverlap, this._text_themes[i]) > 0) overlap = overlap + 1.0;
    if (queryImages.size) {
      var imgOverlap = imageTagOverlap(queryImages, tags, this._image_status[i]);
      if (imgOverlap > 0) overlap = overlap + imgOverlap;
      else if (intentTags.size) overlap = overlap * C.GENERIC_TAG_WEIGHT;
    }
    tagRaw.push(overlap);
  }

  function norm(values) {
    var peak = 0;
    for (var i = 0; i < values.length; i++) if (values[i] > peak) peak = values[i];
    if (peak <= 0) return values.map(function () { return 0; });
    return values.map(function (v) { return v / peak; });
  }
  var lexical = norm(lexicalRaw);
  var semantic = norm(semanticRaw);
  var tag = norm(tagRaw);
  var qPrimary = intentTags.size ? primaryThemeClusters(intentTags) : new Set();
  var ranked = [];
  for (i = 0; i < this.entries.length; i++) {
    var entry = this.entries[i];
    var title = queryImages.size ? imageTitleScore(query, entry.work, queryImages) : titleMatch(query, entry.work);
    if (title <= 0 && isExclusionPhrase(query) && ((entry.text || "").indexOf(query) >= 0 || (entry.work || "").indexOf(query) >= 0)) {
      title = 0.50;
    }
    var affinity = kinshipAffinity(queryRoles, this._kinship_index[i], entry);
    var textThemes = this._text_themes[i];
    var itemThemes = this._item_themes[i];
    var themeHit = intersectSize(qPrimary, textThemes) > 0;
    var themeMatch = intersectSize(qPrimary, itemThemes) > 0;
    var conflict = qPrimary.size > 0 && !themeMatch && itemThemes.size > 0;
    var score;
    if (intentTags.size) {
      score = 0.15 * lexical[i] + 0.20 * semantic[i] + 0.55 * tag[i] + 0.10 * title;
      if (tagRaw[i] <= 0 && title <= 0 && affinity !== "exact" && !themeHit) score *= 0.10;
      if (themeHit) {
        var floor = C.FAMOUS_THEME_BASE + C.FAMOUS_THEME_SPAN * (0.5 * lexical[i] + 0.5 * semantic[i]);
        if (score < floor) score = floor;
      }
      if (conflict) score *= C.THEME_CONFLICT_WEIGHT;
    } else {
      score = 0.30 * lexical[i] + 0.25 * semantic[i] + 0.15 * tag[i] + 0.30 * title;
    }
    if (queryRoles.size) score = applyKinship(score, affinity);
    var imgAff = imageAffinity(queryImages, this._image_status[i]);
    var imageMatch = imgAff === "exact" || imgAff === "tag_only";
    var imageOfficial = officialTagHit(query, queryImages, entry.tags || []);
    if (bareCup) imageOfficial = false;
    // 酒：已标饮酒/酒且正文有醉/饮等→official；无酒事摘句不保护
    if (!imageOfficial && !bareCup && queryImages.has("wine")) {
      var wSt = this._image_status[i].wine;
      if (wSt === "exact" || wSt === "tag_only") {
        var tgs = entry.tags || [];
        if (tgs.indexOf("饮酒") >= 0 || tgs.indexOf("酒") >= 0) {
          var drinkBlob = entry.text || "";
          var drinkBads = ["饮水", "饮马", "饮恨", "匈奴血", "渴饮匈奴"];
          for (var db = 0; db < drinkBads.length; db++) drinkBlob = drinkBlob.split(drinkBads[db]).join(" ");
          var drinkCues = ["醉", "饮", "酌", "觞", "樽", "酒", "酣"];
          for (var dc = 0; dc < drinkCues.length; dc++) {
            if (drinkBlob.indexOf(drinkCues[dc]) >= 0) { imageOfficial = true; break; }
          }
        }
      }
    }
    if (!imageOfficial && queryImages.has("wind") && (this._image_status[i].wind === "exact")) {
      var wfam = IMAGE_BY_NAME.wind;
      var windBlob = stripPhrases((entry.text || "") + (entry.work || ""), (wfam && wfam.exclusions) || []);
      var windKeep = ["晚风","夜风","晨风","寒风","清风","秋风","风雨","风吹","吹风","长风","风急","劲风","朔风","金风","昨夜风","风开"];
      for (var wk = 0; wk < windKeep.length; wk++) {
        if (windBlob.indexOf(windKeep[wk]) >= 0) { imageOfficial = true; break; }
      }
    }
    // 怀念：正文确写「忆江南」「江南忆」的篇目按专名命中保护（与 Python 一致）
    if (!imageOfficial && rawQuery.trim() === "怀念" && ((entry.text || "").indexOf("忆江南") >= 0 || (entry.text || "").indexOf("江南忆") >= 0)) {
      imageOfficial = true;
    }
    // 杏花族：正文确写杏花的篇目按专名命中保护（与 Python 一致）
    if (!imageOfficial && queryImages.has("apricot") && this._image_status[i].apricot === "exact") {
      imageOfficial = true;
    }
    // 舟行：正文确写「回舟」的篇目按专名命中保护（与 Python 一致）
    if (!imageOfficial && rawQuery.trim() === "舟行" && queryImages.has("boat") && (entry.text || "").indexOf("回舟") >= 0) {
      imageOfficial = true;
    }
    if (queryImages.size) {
      // 与 Python 一致：正式专名标签命中时按 exact 计分，避免 tag_only 乘 0.55 后掉到 0.36 以下
      var applyAff = (imageOfficial && imgAff === "tag_only") ? "exact" : imgAff;
      score = applyImage(score, applyAff);
    } else if (imageOfficial) {
      score = Math.max(score, C.ABSOLUTE_FLOOR);
    }
    if (query.indexOf("美景") >= 0 || query.indexOf("风景") >= 0 || query.indexOf("景色") >= 0 || query.indexOf("风光") >= 0) {
      var eTags = new Set(entry.tags || []);
      if (setIntersect(eTags, Array.from(SCENIC_NON_BEAUTY_TAGS)) && !setIntersect(eTags, Array.from(SCENIC_BEAUTY_TAGS))) {
        score *= C.THEME_CONFLICT_WEIGHT;
      }
    }
    var authorMatch = !!pureAuthor && authorFieldMatches(entry.author, pureAuthor);
    if (pureAuthor && !authorMatch && AUTHOR_WITH_PERSON_WORKS[pureAuthor] && (entry.tags || []).indexOf(pureAuthor) >= 0) {
      authorMatch = true;
    }
    var socialMatch = !!pureTheme && entryHasThemeTag(entry, pureTheme);
    if (pureAuthor && !authorMatch) continue;
    if (pureTheme && !socialMatch) continue;
    if (score <= 0) {
      if (!authorMatch && !socialMatch) continue;
      score = 0.0;
    }
    ranked.push({
      entry: entry,
      score: score,
      lexical: lexical[i],
      semantic: semantic[i],
      tag: tag[i],
      theme_match: themeHit || themeMatch,
      image_match: imageMatch,
      image_official: imageOfficial,
      author_match: authorMatch,
      social_match: socialMatch,
    });
  }
  if (pureAuthor || pureTheme) {
    ranked.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var aid = (a.entry && a.entry.id) || "";
      var bid = (b.entry && b.entry.id) || "";
      if (aid < bid) return -1;
      if (aid > bid) return 1;
      return 0;
    });
    return ranked;
  }
  if (bareCup) {
    var byId = {};
    for (var bi = 0; bi < ranked.length; bi++) byId[ranked[bi].entry.id] = ranked[bi];
    var cupKept = [];
    for (var ci = 0; ci < this.entries.length; ci++) {
      var centry = this.entries[ci];
      if (!literalCupHit(centry.text || "", centry.work || "")) continue;
      var ccand = byId[centry.id];
      if (!ccand) {
        ccand = { entry: centry, score: C.ABSOLUTE_FLOOR, lexical: 0, semantic: 0, tag: 0, image_official: true };
      } else {
        if (ccand.score < C.ABSOLUTE_FLOOR) ccand.score = C.ABSOLUTE_FLOOR;
        ccand.image_official = true;
      }
      cupKept.push(ccand);
    }
    ranked = cupKept;
  }
  if (specificPhrase) {
    var keptSpecific = [];
    for (var si = 0; si < ranked.length; si++) {
      var cand = ranked[si];
      var blob = (cand.entry.text || "") + (cand.entry.work || "");
      if (!specificPhraseHits(blob, specificPhrase)) continue;
      if (cand.score < C.ABSOLUTE_FLOOR) cand.score = C.ABSOLUTE_FLOOR;
      cand.image_official = true;
      keptSpecific.push(cand);
    }
    ranked = keptSpecific;
  }
  ranked.sort(function (a, b) { return b.score - a.score; });
  if (limit == null) limit = ranked.length;
  return ranked.slice(0, Math.max(limit, 0));
};

function scoreFloor(top) {
  if (top < C.LOW_TOP) return Math.max(C.ABSOLUTE_FLOOR, top * C.LOW_TOP_RATIO);
  if (top < C.MID_TOP) return Math.max(C.ABSOLUTE_FLOOR, C.MID_RELATIVE_FLOOR * top);
  return Math.max(C.ABSOLUTE_FLOOR, C.STRONG_RELATIVE_FLOOR * top);
}

function qualify(candidates, limit) {
  if (!candidates || !candidates.length) return [];
  var ranked = candidates.slice();
  var anyAuthor = false;
  var i;
  for (i = 0; i < ranked.length; i++) if (ranked[i].author_match) { anyAuthor = true; break; }
  if (anyAuthor) {
    var keptAuthor = ranked.filter(function (c) { return c.author_match; });
    keptAuthor.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var aid = (a.entry && a.entry.id) || "";
      var bid = (b.entry && b.entry.id) || "";
      if (aid < bid) return -1;
      if (aid > bid) return 1;
      return 0;
    });
    if (limit != null) keptAuthor = keptAuthor.slice(0, Math.max(limit, 0));
    return keptAuthor;
  }
  var anySocial = false;
  for (i = 0; i < ranked.length; i++) if (ranked[i].social_match) { anySocial = true; break; }
  if (anySocial) {
    var keptSocial = ranked.filter(function (c) { return c.social_match; });
    keptSocial.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var aid = (a.entry && a.entry.id) || "";
      var bid = (b.entry && b.entry.id) || "";
      if (aid < bid) return -1;
      if (aid > bid) return 1;
      return 0;
    });
    if (limit != null) keptSocial = keptSocial.slice(0, Math.max(limit, 0));
    return keptSocial;
  }
  var imageFiltered = false;
  var i;
  var anyImage = false;
  for (i = 0; i < ranked.length; i++) if (ranked[i].image_match) { anyImage = true; break; }
  if (anyImage) {
    ranked = ranked.filter(function (c) { return c.image_match || c.image_official; });
    imageFiltered = true;
  } else {
    var anyTag = false;
    for (i = 0; i < ranked.length; i++) if (ranked[i].tag > 0 || ranked[i].theme_match) { anyTag = true; break; }
    if (anyTag) {
      var tagged = ranked.filter(function (c) {
        return c.tag > 0 || c.theme_match || c.image_official || (c.lexical >= 0.85 && c.semantic >= 0.80);
      });
      if (tagged.length) ranked = tagged;
    }
  }
  var top = ranked[0].score;
  var floor = scoreFloor(top);
  var kept = [];
  var previous = null;
  for (i = 0; i < ranked.length; i++) {
    var cand = ranked[i];
    if (cand.score < floor) break;
    if (previous && cand.score < previous.score * C.GAP_RATIO) break;
    kept.push(cand);
    previous = cand;
    if (limit != null && kept.length >= Math.max(limit, 0)) break;
  }
  if (limit == null && kept.length > C.SOFT_MAX) {
    if (imageFiltered) {
      var cutoff = kept[C.SOFT_MAX - 1].score;
      kept = kept.filter(function (c) { return c.score >= cutoff; });
    } else {
      var tightFloor = Math.max(C.ABSOLUTE_FLOOR, top * C.CLOSE_TO_TOP);
      var close = kept.filter(function (c) { return c.score >= tightFloor; });
      if (close.length >= C.SOFT_MAX) kept = close;
      else {
        cutoff = kept[C.SOFT_MAX - 1].score;
        kept = kept.filter(function (c) { return c.score >= cutoff; });
      }
    }
  }
  // 正式专名标签已过绝对门槛的，不得因相对门槛、分数断层或条数阀被裁掉。
  var have = {};
  for (i = 0; i < kept.length; i++) have[kept[i].entry.id] = true;
  var extra = [];
  for (i = 0; i < ranked.length; i++) {
    var c = ranked[i];
    if (c.image_official && c.score >= C.ABSOLUTE_FLOOR && !have[c.entry.id]) {
      extra.push(c);
      have[c.entry.id] = true;
    }
  }
  if (extra.length) {
    kept = kept.concat(extra);
    kept.sort(function (a, b) { return b.score - a.score; });
  }
  return kept;
}

module.exports = {
  Retriever: Retriever,
  qualify: qualify,
  qualifyWithPeers: qualifyWithPeers,
  sameSetPeerQuery: sameSetPeerQuery,
  tokenize: tokenize,
  titleMatch: titleMatch,
  titlesExact: titlesExact,
  isCompletePhrase: isCompletePhrase,
  imagesOfQuery: imagesOfQuery,
  extractIntentTags: extractIntentTags,
  prepareQuery: prepareQuery,
  resolvePureAuthor: resolvePureAuthor,
  resolveSocialTheme: resolveSocialTheme,
  simplify: simplify,
  classifyEntryImages: classifyEntryImages,
  kinshipRolesOfEntry: kinshipRolesOfEntry,
  kinshipRolesOfQuery: kinshipRolesOfQuery,
  ABSOLUTE_FLOOR: C.ABSOLUTE_FLOOR,
  C: C,
};
