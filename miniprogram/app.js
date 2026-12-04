/**
 * 寄意 · 微信小程序
 * 检索在本地分包中运行（retrieve.js + 精简语料），不请求外部服务器，也不使用 web-view。
 * project.config.json 的 appid 现为 touristappid，待替换为正式 AppID。
 */

function measure() {
  let win;
  try {
    win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  } catch (e) {
    win = wx.getSystemInfoSync();
  }
  let menu = { top: 0, bottom: 0, height: 32, width: 87, right: 0, left: 0 };
  try {
    const rect = wx.getMenuButtonBoundingClientRect();
    if (rect && rect.height) menu = rect;
  } catch (e) {
    /* 开发者工具部分版本可能取不到胶囊 */
  }
  const statusBarHeight = win.statusBarHeight || 20;
  const menuHeight = menu.height || 32;
  const menuTop = menu.top || statusBarHeight + 6;
  const menuBottom = menu.bottom || menuTop + menuHeight;
  const screenHeight = win.screenHeight || win.windowHeight || 0;
  const safeBottom =
    win.safeArea && screenHeight
      ? Math.max(0, screenHeight - win.safeArea.bottom)
      : 0;
  let navInnerHeight = (menuTop - statusBarHeight) * 2 + menuHeight;
  if (!Number.isFinite(navInnerHeight) || navInnerHeight < menuHeight) {
    navInnerHeight = menuHeight + 12;
  }
  return {
    statusBarHeight,
    menuTop,
    menuBottom,
    menuHeight,
    navInnerHeight,
    safeBottom,
    windowHeight: win.windowHeight || screenHeight,
    windowWidth: win.windowWidth || 375
  };
}

function loadSerifFont() {
  if (!wx.loadFontFace) return;
  wx.loadFontFace({
    family: "Noto Serif SC",
    source: 'url("/fonts/NotoSerifSC-Subset.woff")',
    global: true,
    scopes: ["webview", "native"],
    success() {},
    fail(err) {
      console.warn("[寄意] 衬线字体加载失败，将回退系统宋体", err);
    }
  });
}

App({
  globalData: {
    metrics: null,
    lastQuery: "",
    lastResults: null,
    pendingSearch: null,
    fontReady: false
  },

  onLaunch() {
    this.globalData.metrics = measure();
    loadSerifFont();
  },

  onShow() {
    this.globalData.metrics = measure();
  },

  getMetrics() {
    if (!this.globalData.metrics) {
      this.globalData.metrics = measure();
    }
    return this.globalData.metrics;
  }
});
