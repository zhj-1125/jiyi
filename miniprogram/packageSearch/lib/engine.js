"use strict";

var corpusLib = require("./corpus.js");
var retrieveLib = require("./retrieve.js");
var selectLib = require("./select.js");
var excerptLib = require("./excerpt.js");

var _retriever = null;
var CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

function countPhrase(n) {
  if (n <= 10) return CN_NUM[n] + "句";
  return n + "句";
}

function getRetriever() {
  if (_retriever) return _retriever;
  var raw = require("../data/corpus.slim.json");
  var entries = corpusLib.loadEntries(raw);
  _retriever = new retrieveLib.Retriever(entries);
  _retriever._build();
  return _retriever;
}

function ready() {
  return !!_retriever;
}

function warmup() {
  return getRetriever();
}

function search(query, limit) {
  var r = getRetriever();
  var pool = r.search(query, Math.max(r.entries.length, 40));
  var out = selectLib.select(query, pool, limit == null ? undefined : limit, r);
  // 与接口一致：近代长文只展示原文中连续的相关句子；纯作者检索给开头一小段。
  // 命中篇目、顺序和分数不变，只改这些长文的 text。
  var pureAuthor = retrieveLib.resolvePureAuthor(query, r._author_names) != null;
  var byId = Object.create(null);
  for (var i = 0; i < r.entries.length; i++) byId[r.entries[i].id] = r.entries[i];
  out.results = (out.results || []).map(function (item) {
    var entry = byId[item.id];
    if (!entry || item.text !== entry.text || !excerptLib.isModernLongProse(entry)) return item;
    var shown = excerptLib.displayText(entry, String(query || "").trim(), pureAuthor);
    if (!shown || entry.text.indexOf(shown) < 0) return item;
    var copy = {};
    for (var k in item) copy[k] = item[k];
    copy.text = shown;
    return copy;
  });
  return out;
}

function verseLines(text) {
  var raw = String(text || "").trim();
  if (!raw) return [];
  var parts;
  try {
    parts = raw.split(/(?<=[，。！？；、!?.\n])/);
  } catch (e) {
    parts = raw.split(/([，。！？；、!?.\n])/);
    var merged = [];
    for (var i = 0; i < parts.length; i += 2) {
      merged.push((parts[i] || "") + (parts[i + 1] || ""));
    }
    parts = merged;
  }
  parts = parts
    .map(function (s) {
      return s.replace(/\s+/g, "").trim();
    })
    .filter(Boolean);
  return parts.length ? parts : [raw];
}

function toVerses(results) {
  return (results || []).map(function (item) {
    return {
      id: item.id,
      lines: verseLines(item.text),
      author: item.author,
      dynasty: item.dynasty,
      title: item.work,
      gloss: item.explanation,
      source: item.citation || item.source || "",
      score: item.score,
      reason: item.reason,
    };
  });
}

module.exports = {
  getRetriever: getRetriever,
  warmup: warmup,
  ready: ready,
  search: search,
  verseLines: verseLines,
  toVerses: toVerses,
  countPhrase: countPhrase,
};
