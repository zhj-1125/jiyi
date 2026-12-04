"use strict";

/**
 * Compare the ported JS retriever (same modules + slim corpus) with
 * the live service at http://127.0.0.1:8760.
 */
var http = require("http");
var path = require("path");
var engine = require(path.join(__dirname, "../packageSearch/lib/engine.js"));

var API = "http://127.0.0.1:8760";

var QUERIES = [
  "白雪歌",
  "靜夜思",
  "静夜思",
  "兰花",
  "木兰花",
  "江南",
  "己亥杂诗",
  "亡妻",
  "想妻子",
  "失恋",
  "失恋了",
  "自信",
  "很自信",
  "紫菜花开的时候",
  "你是人间的四月天",
  "人间的四月天",
  "四月天",
  "落花生",
  "秋天的枯藤老树",
  "枯藤老树昏鸦",
  "天净沙",
  "感谢母亲",
  "想鼓励自己坚持下去",
  "坚持",
  "爱情里的离愁",
  "春天将尽的感伤",
  "荷花",
  "梅花",
  "菊花",
  "雪",
  // known edge cases — should remain unchanged vs the live API
  "木莲",
  "莲灯",
  "黄梅时节",
  "遥知不是雪",
  "春宫怨",
  "灯市红莲",
  // emotion / scenery / imagery (this retrieval pass)
  "开心",
  "高兴",
  "快乐",
  "欢喜",
  "愉快",
  "遗憾",
  "可惜",
  "后悔",
  "回忆",
  "怀念",
  "追忆",
  "朝霞",
  "早霞",
  "晚霞",
  "夕霞",
  "彩霞",
  "霞",
  "美景",
  "夕阳",
  "斜阳",
  "落日",
  "日出",
  "日落",
  "日暮",
  "日暮里",
  "东边日出",
  "月",
  "雁",
  "柳",
  "霜",
  "花",
  "鸟",
  "春",
  "风",
  "云",
  "江",
  "河",
  "山",
  "雨",
  "雪",
  "落花",
  "欢乐",
  "难过",
  "伤心",
  "风光",
  "残阳",
  "月亮",
  "月光",
  "妈妈",
  "母亲",
  "边疆",
  "边塞",
  "塞外",
  "加油",
  "励志",
  "看开",
  "孤单",
  "发愁",
  "家乡",
  "故乡",
  "朋友",
  "友人",
  "孩子",
  "子女",
  "老婆",
  "妻子",
  "爸爸",
  "父亲",
  "下雪",
  "下雨",
  "柳树",
  "李白",
  "杜甫",
  "苏轼",
  "鲁迅",
  "李商隐",
  "苏东坡",
  "李太白",
  "青莲",
  "周树人",
  "李商隐落花",
  "李白 月",
  "诗经",
  "孔子",
  "论语",
  "佚名",
  "杜工部",
  "杜少陵",
  "香山居士",
  "青莲居士",
  "稼轩",
  "昌黎",
  "摩诓",
  "香山",
  "工部",
  "少陵",
  "子瞻",
  "李义山",
  "王摩诓",
  "王摩诘",
  "王摩谩",
  "辛稼轩",
  "辛稽轩",
  "李 白",
  "韩愈",
  "辛弃疾",
  "王维",
  "白居易",
  "国泰民安",
  "太平盛世",
  "繁华",
  "破败",
  "荒芜",
  "残酷统治",
  "苛政",
  "民生疾苦",
  "民不聊生",
  "王朝更迭",
  "改朝换代",
  "贪污腐败",
  "贪官",
  "腐败",
  "太平",
  "摩诘",
  "杜樊川",
  "周美成",
  "姜白石",
  "陶彭泽",
  "诗",
  "易",
  "清真",
  "小山",
  "乐天",
  "诗三百",
  "毛诗",
  "孔丘",
  "仲尼",
  "孔夫子",
  "无咎",
  "礼记",
];

function getJson(url) {
  return new Promise(function (resolve, reject) {
    http
      .get(url, function (res) {
        var buf = "";
        res.on("data", function (c) { buf += c; });
        res.on("end", function () {
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch (e) { reject(new Error("bad json from " + url + ": " + buf.slice(0, 200))); }
        });
      })
      .on("error", reject);
  });
}

function postSearch(query) {
  return new Promise(function (resolve, reject) {
    var payload = JSON.stringify({ query: query });
    var req = http.request(
      {
        hostname: "127.0.0.1",
        port: 8760,
        path: "/api/search",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      },
      function (res) {
        var buf = "";
        res.on("data", function (c) { buf += c; });
        res.on("end", function () {
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch (e) { reject(new Error("bad search json: " + buf.slice(0, 300))); }
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function apiResults(body) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.results)) return body.results;
  if (body && Array.isArray(body.items)) return body.items;
  return [];
}

function summarize(list) {
  if (!list.length) return { n: 0, first: null, ids: [] };
  var first = list[0];
  return {
    n: list.length,
    first: {
      id: first.id,
      title: first.work || first.title,
      score: first.score,
      author: first.author,
    },
    ids: list.map(function (x) { return x.id; }),
    scores: list.map(function (x) { return x.score; }),
  };
}

function diffLists(jsList, apiList) {
  var diffs = [];
  var n = Math.max(jsList.length, apiList.length);
  var jsIds = jsList.map(function (x) { return x.id; });
  var apiIds = apiList.map(function (x) { return x.id; });
  var jsSet = {};
  var apiSet = {};
  jsIds.forEach(function (id) { jsSet[id] = 1; });
  apiIds.forEach(function (id) { apiSet[id] = 1; });
  apiIds.forEach(function (id) {
    if (!jsSet[id]) diffs.push({ type: "missing", id: id });
  });
  jsIds.forEach(function (id) {
    if (!apiSet[id]) diffs.push({ type: "extra", id: id });
  });
  var common = Math.min(jsList.length, apiList.length);
  for (var i = 0; i < common; i++) {
    if (jsList[i].id !== apiList[i].id) {
      diffs.push({
        type: "rank",
        at: i,
        js: jsList[i].id + "@" + jsList[i].score,
        api: apiList[i].id + "@" + apiList[i].score,
      });
    } else {
      var a = Number(apiList[i].score);
      var b = Number(jsList[i].score);
      if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > 0.00015) {
        diffs.push({
          type: "score",
          at: i,
          id: jsList[i].id,
          js: b,
          api: a,
          delta: +(b - a).toFixed(6),
        });
      }
    }
  }
  if (jsList.length !== apiList.length) {
    diffs.push({ type: "count", js: jsList.length, api: apiList.length });
  }
  return diffs;
}

(async function main() {
  var health = await getJson(API + "/api/health");
  console.log("HEALTH", JSON.stringify(health.body));
  if (!health.body || health.body.entries !== 984 || health.body.using_official !== true) {
    console.error("Live service is not the expected official 984 corpus.");
  }

  console.log("Building JS retriever…");
  var t0 = Date.now();
  engine.warmup();
  console.log("warmup_ms", Date.now() - t0);

  var report = [];
  for (var i = 0; i < QUERIES.length; i++) {
    var q = QUERIES[i];
    var t1 = Date.now();
    var jsOut = engine.search(q);
    var jsMs = Date.now() - t1;
    var jsList = jsOut.results || [];
    var apiOut = await postSearch(q);
    var apiList = apiResults(apiOut.body);
    var jsSum = summarize(jsList);
    var apiSum = summarize(apiList);
    var diffs = diffLists(jsList, apiList);
    var row = {
      query: q,
      js_ms: jsMs,
      js: jsSum,
      api: apiSum,
      diffs: diffs,
    };
    report.push(row);
    var flag = diffs.length ? "DIFF" : "OK";
    var jf = jsSum.first;
    var af = apiSum.first;
    console.log(
      "[" + flag + "] 「" + q + "」 js=" + jsSum.n + " api=" + apiSum.n +
      "  jsFirst=" + (jf ? jf.id + "《" + jf.title + "》 " + jf.score : "∅") +
      "  apiFirst=" + (af ? af.id + "《" + af.title + "》 " + af.score : "∅") +
      "  diffs=" + diffs.length + "  " + jsMs + "ms"
    );
    if (diffs.length) {
      diffs.slice(0, 12).forEach(function (d) {
        console.log("    ", JSON.stringify(d));
      });
      if (diffs.length > 12) console.log("    … +" + (diffs.length - 12) + " more");
    }
  }

  var outPath = path.join(__dirname, "compare_api_report.json");
  require("fs").writeFileSync(outPath, JSON.stringify(report, null, 2));
  var ok = report.filter(function (r) { return r.diffs.length === 0; }).length;
  var bad = report.length - ok;
  console.log("\nSUMMARY matched", ok, "differed", bad, "of", report.length);
  console.log("wrote", outPath);
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
