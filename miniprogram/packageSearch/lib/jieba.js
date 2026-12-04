/**
 * Pure-JS jieba (0.42.1-compatible): prefix dict + DAG max-probability + HMM.
 * Dictionary and HMM tables ship in the search subpackage.
 * MIT-licensed algorithm after fxsjy/jieba; fflate (MIT) inflates the HMM tables.
 */
"use strict";

var MIN_FLOAT = -3.14e100;
var reHanDefault = /([\u4E00-\u9FD5a-zA-Z0-9+#&._%\-]+)/;
var reSkipDefault = /(\r\n|\s)/;
var reEng = /[a-zA-Z0-9]/;
var reHanHmm = /([\u4E00-\u9FD5]+)/;
var reSkipHmm = /([a-zA-Z0-9]+(?:\.\d+)?%?)/;

var PrevStatus = {
  B: ["E", "S"],
  M: ["M", "B"],
  S: ["S", "E"],
  E: ["B", "M"],
};

var FREQ = null;
var TOTAL = 0;
var HMM = null;
var initialized = false;

// JS strings are UTF-16; iterate/slice by Unicode code point like Python 3.
function cps(s) {
  return Array.from(s == null ? "" : String(s));
}
function joinCps(arr, start, end) {
  if (start == null) return arr.join("");
  return arr.slice(start, end).join("");
}

function b64ToU8(b64) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var lookup = new Uint8Array(256);
  for (var i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  var clean = String(b64).replace(/[^A-Za-z0-9+/]/g, "");
  var len = clean.length;
  var pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  var outLen = (len * 3) / 4 - pad;
  var out = new Uint8Array(outLen);
  var p = 0;
  for (var j = 0; j < len; j += 4) {
    var a = lookup[clean.charCodeAt(j)];
    var b = lookup[clean.charCodeAt(j + 1)];
    var c = lookup[clean.charCodeAt(j + 2)];
    var d = lookup[clean.charCodeAt(j + 3)];
    var n = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) out[p++] = (n >> 16) & 255;
    if (p < outLen) out[p++] = (n >> 8) & 255;
    if (p < outLen) out[p++] = n & 255;
  }
  return out;
}

function utf8Decode(u8) {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(u8);
  }
  var s = "";
  for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch (e) {
    return s;
  }
}

function initialize() {
  if (initialized) return;
  var dictText = require("../data/jieba-dict.js");
  var meta = require("../data/meta.json");
  var fflate = require("./fflate.js");
  var b64 = require("../data/hmm-emit.b64.js");
  var freq = Object.create(null);
  var lines = String(dictText).split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var parts = line.split(" ");
    if (parts.length < 2) continue;
    var word = parts[0];
    var f = parseInt(parts[1], 10);
    freq[word] = f;
    for (var ch = 1; ch < word.length; ch++) {
      var wfrag = word.slice(0, ch + 1);
      // gen_pfdict adds prefixes including the full word already set;
      // prefixes shorter than the word get 0 if missing.
      // loop is 0..len-1 in Python: word[:ch+1] for ch in xrange(len(word))
    }
  }
  // prefixes: match jieba gen_pfdict exactly
  freq = Object.create(null);
  for (i = 0; i < lines.length; i++) {
    line = lines[i].trim();
    if (!line) continue;
    parts = line.split(" ");
    if (parts.length < 2) continue;
    word = parts[0];
    f = parseInt(parts[1], 10);
    freq[word] = f;
    for (var k = 0; k < word.length; k++) {
      var frag = word.slice(0, k + 1);
      if (freq[frag] === undefined) freq[frag] = 0;
    }
  }
  FREQ = freq;
  TOTAL = meta.official_total;
  var gz = b64ToU8(b64);
  var raw = fflate.gunzipSync(gz);
  HMM = JSON.parse(utf8Decode(raw));
  initialized = true;
}


function getDAG(chars) {
  var DAG = {};
  var N = chars.length;
  for (var k = 0; k < N; k++) {
    var tmplist = [];
    var i = k;
    var frag = chars[k];
    while (i < N && Object.prototype.hasOwnProperty.call(FREQ, frag)) {
      if (FREQ[frag]) tmplist.push(i);
      i += 1;
      frag = joinCps(chars, k, i + 1);
    }
    if (!tmplist.length) tmplist.push(k);
    DAG[k] = tmplist;
  }
  return DAG;
}

function calc(chars, DAG, route) {
  var N = chars.length;
  route[N] = [0, 0];
  var logtotal = Math.log(TOTAL);
  for (var idx = N - 1; idx >= 0; idx--) {
    var bestScore = -Infinity;
    var bestX = idx;
    var nodes = DAG[idx];
    for (var t = 0; t < nodes.length; t++) {
      var x = nodes[t];
      var piece = joinCps(chars, idx, x + 1);
      var fq = FREQ[piece];
      if (!fq) fq = 1;
      var score = Math.log(fq) - logtotal + route[x + 1][0];
      if (score > bestScore || (score === bestScore && x > bestX)) {
        bestScore = score;
        bestX = x;
      }
    }
    route[idx] = [bestScore, bestX];
  }
}

function viterbi(chars) {
  var states = ["B", "M", "E", "S"];
  var start_p = HMM.start;
  var trans_p = HMM.trans;
  var emit_p = HMM.emit;
  var V = [{}];
  var path = {};
  var y, t, y0, em_p, cand, state, best, si, pi;
  for (si = 0; si < states.length; si++) {
    y = states[si];
    V[0][y] = start_p[y] + (emit_p[y][chars[0]] !== undefined ? emit_p[y][chars[0]] : MIN_FLOAT);
    path[y] = [y];
  }
  for (t = 1; t < chars.length; t++) {
    V.push({});
    var newpath = {};
    for (si = 0; si < states.length; si++) {
      y = states[si];
      em_p = emit_p[y][chars[t]] !== undefined ? emit_p[y][chars[t]] : MIN_FLOAT;
      best = -Infinity;
      state = PrevStatus[y][0];
      var prevs = PrevStatus[y];
      for (pi = 0; pi < prevs.length; pi++) {
        y0 = prevs[pi];
        cand = V[t - 1][y0] + (trans_p[y0][y] !== undefined ? trans_p[y0][y] : MIN_FLOAT) + em_p;
        if (cand > best || (cand === best && y0 > state)) {
          best = cand;
          state = y0;
        }
      }
      V[t][y] = best;
      newpath[y] = path[state].concat([y]);
    }
    path = newpath;
  }
  var last = chars.length - 1;
  var pE = V[last].E;
  var pS = V[last].S;
  state = pS > pE || (pS === pE && "S" > "E") ? "S" : "E";
  return path[state];
}

function hmmCutBlock(sentence) {
  var chars = typeof sentence === "string" ? cps(sentence) : sentence;
  var posList = viterbi(chars);
  var begin = 0;
  var nexti = 0;
  var out = [];
  for (var i = 0; i < chars.length; i++) {
    var pos = posList[i];
    if (pos === "B") begin = i;
    else if (pos === "E") {
      out.push(joinCps(chars, begin, i + 1));
      nexti = i + 1;
    } else if (pos === "S") {
      out.push(chars[i]);
      nexti = i + 1;
    }
  }
  if (nexti < chars.length) out.push(joinCps(chars, nexti));
  return out;
}

function isHanHmmBlock(blk) {
  if (!blk) return false;
  var arr = cps(blk);
  for (var i = 0; i < arr.length; i++) {
    var c = arr[i].codePointAt(0);
    if (c < 0x4e00 || c > 0x9fd5) return false;
  }
  return arr.length > 0;
}

function finalsegCut(sentence) {
  var blocks = String(sentence).split(reHanHmm);
  var out = [];
  for (var i = 0; i < blocks.length; i++) {
    var blk = blocks[i];
    if (!blk) continue;
    if (isHanHmmBlock(blk)) {
      var words = hmmCutBlock(blk);
      for (var j = 0; j < words.length; j++) out.push(words[j]);
    } else {
      var tmp = blk.split(reSkipHmm);
      for (var k = 0; k < tmp.length; k++) if (tmp[k]) out.push(tmp[k]);
    }
  }
  return out;
}

function cutDAG(sentence) {
  var chars = typeof sentence === "string" ? cps(sentence) : sentence;
  var DAG = getDAG(chars);
  var route = {};
  calc(chars, DAG, route);
  var x = 0;
  var buf = "";
  var N = chars.length;
  var out = [];
  function flushBuf() {
    if (!buf) return;
    var bufChars = cps(buf);
    if (bufChars.length === 1) {
      out.push(buf);
    } else if (!FREQ[buf]) {
      var rec = finalsegCut(buf);
      for (var i = 0; i < rec.length; i++) out.push(rec[i]);
    } else {
      for (var j = 0; j < bufChars.length; j++) out.push(bufChars[j]);
    }
    buf = "";
  }
  while (x < N) {
    var y = route[x][1] + 1;
    var lWord = joinCps(chars, x, y);
    if (y - x === 1) {
      buf += lWord;
    } else {
      flushBuf();
      out.push(lWord);
    }
    x = y;
  }
  flushBuf();
  return out;
}

function isHanDefaultBlock(blk) {
  // Python re_han_default.match(blk) — whole block is han/alnum/symbols
  return /^[\u4E00-\u9FD5a-zA-Z0-9+#&._%\-]+$/.test(blk);
}

function splitKeep(re, text) {
  return String(text).split(re);
}

function lcut(sentence, opts) {
  initialize();
  sentence = sentence == null ? "" : String(sentence);
  if (!sentence) return [];
  var hmm = !opts || opts.HMM !== false;
  var blocks = splitKeep(reHanDefault, sentence);
  var out = [];
  for (var i = 0; i < blocks.length; i++) {
    var blk = blocks[i];
    if (!blk) continue;
    if (isHanDefaultBlock(blk)) {
      var words = hmm ? cutDAG(blk) : cutDAGNoHmm(blk);
      for (var j = 0; j < words.length; j++) out.push(words[j]);
    } else {
      var tmp = splitKeep(reSkipDefault, blk);
      for (var k = 0; k < tmp.length; k++) {
        var x = tmp[k];
        if (!x) continue;
        if (/^(\r\n|\s)$/.test(x)) {
          out.push(x);
        } else {
          var chs = cps(x);
          for (var c = 0; c < chs.length; c++) out.push(chs[c]);
        }
      }
    }
  }
  return out;
}

function cutDAGNoHmm(sentence) {
  var chars = typeof sentence === "string" ? cps(sentence) : sentence;
  var DAG = getDAG(chars);
  var route = {};
  calc(chars, DAG, route);
  var x = 0;
  var buf = "";
  var N = chars.length;
  var out = [];
  while (x < N) {
    var y = route[x][1] + 1;
    var lWord = joinCps(chars, x, y);
    if (reEng.test(lWord) && cps(lWord).length === 1) {
      buf += lWord;
      x = y;
    } else {
      if (buf) {
        out.push(buf);
        buf = "";
      }
      out.push(lWord);
      x = y;
    }
  }
  if (buf) out.push(buf);
  return out;
}


module.exports = {
  initialize: initialize,
  lcut: lcut,
  FREQ: function () {
    initialize();
    return FREQ;
  },
};
