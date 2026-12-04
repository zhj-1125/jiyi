function padTop(metrics) {
  const status = (metrics && metrics.statusBarHeight) || 20;
  const menuBottom = (metrics && metrics.menuBottom) || status + 32;
  return Math.max(status + 56, menuBottom + 24);
}

Page({
  data: {
    mood: "",
    invalid: false,
    loading: false,
    focused: false,
    keyboardHeight: 0,
    inputPadTop: 76
  },

  onLoad(query) {
    const app = getApp();
    const metrics = app.getMetrics();
    const data = { inputPadTop: padTop(metrics) };
    if (app.globalData.lastQuery) {
      data.mood = app.globalData.lastQuery;
    }
    this.setData(data);
    if (query && query.demo === "loading") {
      this.setData({ loading: true });
      this._holdLoading = true;
    }
  },

  onShow() {
    const app = getApp();
    if (app.globalData.lastQuery && !this.data.loading) {
      this.setData({ mood: app.globalData.lastQuery });
    }
    if (app.globalData.pendingSearch && !this._holdLoading) {
      const mood = app.globalData.pendingSearch;
      app.globalData.pendingSearch = null;
      this.setData({ mood, invalid: false });
      this._beginSearch(mood);
    }
  },

  onUnload() {
    this._clearTimer();
    this._clearWait();
  },

  onEngineReady() {
    this._engineReady = true;
    this._engineError = null;
    if (this._pendingQuery) {
      const value = this._pendingQuery;
      this._pendingQuery = null;
      this._runSearch(value);
    }
  },

  onEngineFail(e) {
    this._engineReady = false;
    this._engineError = (e && e.detail) || { message: "engine fail" };
    if (this._pendingQuery) {
      const value = this._pendingQuery;
      this._pendingQuery = null;
      this._goError(value);
    }
  },

  onInput(e) {
    const mood = e.detail.value;
    const patch = { mood };
    if (this.data.invalid && String(mood).trim()) {
      patch.invalid = false;
    }
    this.setData(patch);
  },

  onFocus() {
    this.setData({ focused: true });
  },

  onBlur() {
    this.setData({ focused: false });
  },

  onKeyboardHeight(e) {
    const height = (e.detail && e.detail.height) || 0;
    this.setData({ keyboardHeight: height });
  },

  onChip(e) {
    const mood = (e.currentTarget.dataset.mood || "").trim();
    if (!mood) return;
    this.setData({ mood, invalid: false });
    this._beginSearch(mood);
  },

  onSubmit() {
    const value = String(this.data.mood || "").trim();
    if (!value) {
      this.setData({ invalid: true });
      return;
    }
    this.setData({ invalid: false });
    this._beginSearch(value);
  },

  onCancel() {
    this._clearTimer();
    this._clearWait();
    this._cancelled = true;
    this._pendingQuery = null;
    this._holdLoading = false;
    this.setData({ loading: false });
  },

  _beginSearch(value) {
    const app = getApp();
    app.globalData.lastQuery = value;
    this._clearTimer();
    this._cancelled = false;
    this.setData({ loading: true, keyboardHeight: 0 });

    // Yield a frame so the design's loading mark can paint, then run local JS search.
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this._holdLoading || this._cancelled) return;
      this._runSearch(value);
    }, 40);
  },

  _retriever() {
    return this.selectComponent("#retriever");
  },

  _runSearch(value) {
    const comp = this._retriever();
    if (!comp || !comp.isReady()) {
      if (this._engineError) {
        this._goError(value);
        return;
      }
      this._pendingQuery = value;
      this._clearWait();
      this._waitTimer = setTimeout(() => {
        this._waitTimer = null;
        if (this._cancelled || this._holdLoading) return;
        if (this._retriever() && this._retriever().isReady()) {
          this._runSearch(value);
        } else if (this._engineError) {
          this._goError(value);
        } else {
          this._pendingQuery = value;
        }
      }, 80);
      return;
    }

    try {
      const out = comp.search(value);
      const verses = comp.toVerses(out.results || []);
      const app = getApp();
      app.globalData.lastResults = {
        query: value,
        verses: verses,
        strategy: out.strategy || "score"
      };
      this.setData({ loading: false });
      if (!verses.length) {
        wx.navigateTo({
          url: "/packageSearch/pages/result/result?empty=1&q=" + encodeURIComponent(value)
        });
        return;
      }
      wx.navigateTo({
        url: "/packageSearch/pages/result/result?q=" + encodeURIComponent(value)
      });
    } catch (err) {
      console.error("[寄意] 本地检索失败", err);
      this._goError(value);
    }
  },

  _goError(value) {
    const app = getApp();
    app.globalData.lastResults = { query: value, verses: [], strategy: "error" };
    this.setData({ loading: false });
    wx.navigateTo({
      url: "/packageSearch/pages/result/result?error=1&q=" + encodeURIComponent(value)
    });
  },

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  },

  _clearWait() {
    if (this._waitTimer) {
      clearTimeout(this._waitTimer);
      this._waitTimer = null;
    }
  }
});
