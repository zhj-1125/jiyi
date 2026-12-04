"use strict";

var retrieve = require("./retrieve.js");
var corpus = require("./corpus.js");

function pythonRound(x, ndigits) {
  var p = Math.pow(10, ndigits);
  var y = Number(x) * p;
  var sign = y < 0 ? -1 : 1;
  y = Math.abs(y);
  var f = Math.floor(y);
  var diff = y - f;
  var eps = 1e-10;
  var n;
  if (diff > 0.5 + eps) n = f + 1;
  else if (diff < 0.5 - eps) n = f;
  else n = f % 2 === 0 ? f : f + 1;
  return (sign * n) / p;
}

function fallbackReason(cand) {
  if (cand.tag >= 0.5 && cand.entry.tags && cand.entry.tags.length) {
    return "与「" + cand.entry.tags.slice(0, 3).join("、") + "」相近，适合用来寄托这份心情。";
  }
  if (cand.semantic >= cand.lexical) {
    return "与你要表达的意思较为接近。";
  }
  return "字词与你的描述相合，出自核对过的原文。";
}

function pack(cand, reason) {
  var entry = cand.entry;
  return {
    id: entry.id,
    text: entry.text,
    work: entry.work,
    author: entry.author,
    dynasty: entry.dynasty,
    source: entry.source,
    explanation: entry.explanation,
    citation: corpus.citation(entry),
    tags: (entry.tags || []).slice(),
    reason: reason,
    score: pythonRound(Number(cand.score), 4),
  };
}

function scorePick(candidates, limit) {
  var chosen = limit == null ? candidates : candidates.slice(0, Math.max(limit, 0));
  return chosen.map(function (c) {
    return pack(c, fallbackReason(c));
  });
}

function select(query, candidates, limit, retriever) {
  if (!candidates || !candidates.length) {
    return { results: [], strategy: "none" };
  }
  var qualified = retriever
    ? retrieve.qualifyWithPeers(retriever, query, candidates)
    : retrieve.qualify(candidates);
  if (!qualified.length) {
    return { results: [], strategy: "none" };
  }
  return { results: scorePick(qualified, limit), strategy: "score" };
}

module.exports = {
  select: select,
  scorePick: scorePick,
  pack: pack,
  fallbackReason: fallbackReason,
  pythonRound: pythonRound,
};
