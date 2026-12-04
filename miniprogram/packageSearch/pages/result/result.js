const engine = require("../../lib/engine.js");

const EMPTY_TITLE = "这一回，旧文里没有寻到贴切的句子";
const EMPTY_DESC = "不妨换个词，或把心意说得再具体一些。";
const ERROR_TITLE = "这一回，检索没有成功";
const ERROR_DESC = "请稍后再试，或返回后再寻一次。";

function decodeQ(q) {
  if (!q) return "";
  try {
    return decodeURIComponent(q);
  } catch (e) {
    return q;
  }
}

function headerText(query, n) {
  if (query) return "就「" + query + "」寻得" + engine.countPhrase(n);
  return "寻得" + engine.countPhrase(n);
}

Page({
  data: {
    empty: false,
    failed: false,
    emptyTitle: EMPTY_TITLE,
    emptyDesc: EMPTY_DESC,
    queryText: "",
    verses: []
  },

  onLoad(query) {
    const q = decodeQ(query && query.q);
    if (q) getApp().globalData.lastQuery = q;

    if (query && query.error === "1") {
      this._showError();
      return;
    }

    if (query && query.empty === "1") {
      this._showEmpty();
      return;
    }

    const pack = getApp().globalData.lastResults;
    if (pack && pack.strategy === "error" && (!pack.verses || !pack.verses.length)) {
      this._showError();
      return;
    }

    let verses = pack && pack.verses ? pack.verses : [];
    const packQuery = (pack && pack.query) || q || "";

    // Direct open (compile mode / reload) with only q: run local search here.
    if ((!verses || !verses.length) && q) {
      try {
        const out = engine.search(q);
        verses = engine.toVerses(out.results || []);
        getApp().globalData.lastResults = {
          query: q,
          verses: verses,
          strategy: out.strategy || "score"
        };
      } catch (err) {
        console.error("[寄意] 本地检索失败", err);
        this._showError();
        return;
      }
    }

    if (!verses.length) {
      this._showEmpty();
      return;
    }

    this.setData({
      empty: false,
      failed: false,
      verses: verses,
      queryText: headerText(packQuery || q, verses.length)
    });
  },

  _showEmpty() {
    this.setData({
      empty: true,
      failed: false,
      verses: [],
      queryText: "",
      emptyTitle: EMPTY_TITLE,
      emptyDesc: EMPTY_DESC
    });
  },

  _showError() {
    this.setData({
      empty: false,
      failed: true,
      verses: [],
      queryText: "",
      emptyTitle: ERROR_TITLE,
      emptyDesc: ERROR_DESC
    });
  },

  onBack() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: "/pages/input/input" });
    }
  },

  onChip(e) {
    const mood = (e.currentTarget.dataset.mood || "").trim();
    if (!mood) return;
    const app = getApp();
    app.globalData.lastQuery = mood;
    app.globalData.pendingSearch = mood;
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: "/pages/input/input" });
    }
  }
});
