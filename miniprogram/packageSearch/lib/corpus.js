"use strict";

function asTagList(value) {
  if (value == null || value === "") return [];
  if (typeof value === "string") {
    return value
      .replace(/，/g, ",")
      .replace(/；/g, ",")
      .replace(/;/g, ",")
      .split(",")
      .map(function (p) { return p.trim(); })
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    var out = [];
    for (var i = 0; i < value.length; i++) out = out.concat(asTagList(value[i]));
    return out;
  }
  var s = String(value).trim();
  return s ? [s] : [];
}

function mergeTags(raw) {
  // Read every tags_* facet (emotion/person/place/season/weather/image/allusion/theme,
  // plus the legacy emotion/scene unions) and the plain tags field.
  var seen = Object.create(null);
  var tags = [];
  var sources = [];
  if (raw && typeof raw === "object") {
    var keys = Object.keys(raw);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].indexOf("tags_") === 0) sources.push(raw[keys[i]]);
    }
    sources.push(raw.tags);
  }
  for (var s = 0; s < sources.length; s++) {
    var list = asTagList(sources[s]);
    for (var j = 0; j < list.length; j++) {
      if (!seen[list[j]]) {
        seen[list[j]] = 1;
        tags.push(list[j]);
      }
    }
  }
  return tags;
}

function normalize(raw) {
  var work = String(raw.title || raw.work || "").trim();
  var author = String(raw.author || "").trim();
  var source = String(raw.source_work || raw.source || "").trim();
  if (!author) author = work || "佚名";
  return {
    id: String(raw.id || "").trim(),
    text: String(raw.original || raw.text || "").trim(),
    work: work,
    author: author,
    source: source,
    explanation: String(raw.annotation || raw.explanation || "").trim(),
    dynasty: String(raw.dynasty || "").trim(),
    tags: mergeTags(raw),
    citation_ref: String(raw.citation || "").trim(),
    source_url: String(raw.source_url || "").trim(),
  };
}

function citation(entry) {
  var parts = [];
  if (entry.author && entry.author !== entry.work) parts.push(entry.author);
  if (entry.work) parts.push(entry.work);
  if (entry.dynasty) parts.push(entry.dynasty);
  var head = parts.join(" · ");
  var base = entry.source ? (head ? head + "（" + entry.source + "）" : entry.source) : head;
  if (entry.citation_ref && base.indexOf(entry.citation_ref) < 0) {
    return base ? base + "；" + entry.citation_ref : entry.citation_ref;
  }
  return base;
}

function loadEntries(rawList) {
  var out = [];
  var seen = Object.create(null);
  var list = rawList || [];
  for (var i = 0; i < list.length; i++) {
    var e = normalize(list[i]);
    if (!e.id || !e.text || !e.work || !e.source || !e.explanation) continue;
    if (seen[e.id]) continue;
    seen[e.id] = 1;
    out.push(e);
  }
  return out;
}

module.exports = { loadEntries: loadEntries, citation: citation, normalize: normalize, mergeTags: mergeTags };
