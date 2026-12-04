function navMetrics() {
  const app = getApp();
  const metrics = (app && app.getMetrics ? app.getMetrics() : {}) || {};
  const statusBarHeight = metrics.statusBarHeight || 20;
  const menuHeight = metrics.menuHeight || 32;
  const menuTop =
    metrics.menuTop ||
    (metrics.menuBottom ? metrics.menuBottom - menuHeight : statusBarHeight + 6);
  // Official custom-nav recipe: side padding around the capsule so 「返回」
  // shares the capsule's vertical center, not only a status-bar offset.
  let navInnerHeight = (menuTop - statusBarHeight) * 2 + menuHeight;
  if (!Number.isFinite(navInnerHeight) || navInnerHeight < menuHeight) {
    navInnerHeight = menuHeight + 12;
  }
  return {
    statusBarHeight,
    menuHeight: Math.max(menuHeight, 32),
    navInnerHeight
  };
}

Component({
  data: {
    statusBarHeight: 20,
    menuHeight: 32,
    navInnerHeight: 44
  },
  lifetimes: {
    attached() {
      this._applyMetrics();
    }
  },
  pageLifetimes: {
    show() {
      this._applyMetrics();
    }
  },
  methods: {
    _applyMetrics() {
      this.setData(navMetrics());
    },
    onBack() {
      this.triggerEvent("back");
    }
  }
});
