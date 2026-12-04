const engine = require("../../lib/engine.js");

Component({
  lifetimes: {
    attached() {
      try {
        engine.warmup();
        this._ready = true;
        this.triggerEvent("ready");
      } catch (err) {
        console.error("[寄意] 检索索引未能建立", err);
        this._ready = false;
        this._error = err;
        this.triggerEvent("fail", { message: (err && err.message) || "warmup failed" });
      }
    }
  },
  methods: {
    isReady() {
      return !!this._ready;
    },
    search(query) {
      if (this._error && !this._ready) {
        throw this._error;
      }
      return engine.search(query);
    },
    toVerses(results) {
      return engine.toVerses(results);
    },
    countPhrase(n) {
      return engine.countPhrase(n);
    }
  }
});
