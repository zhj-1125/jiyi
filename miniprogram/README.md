# 寄意 · 微信小程序（本地检索第一版）

用[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)打开本目录即可编译预览：

```
/workspace/shiwen/miniprogram/
```

不要打开上级 `shiwen/`，也不要打开界面稿目录 `/workspace/shiwen/design/miniprogram/`（那是纯界面稿，不含检索）。

## AppID

`project.config.json` 里的 `appid` 目前是占位符 **`touristappid`**。请换成你自己的微信小程序 AppID 后再真机预览或上传。不要使用编造的正式 AppID。

建议基础库 **≥ 2.32.3**（CSS 变量、自定义导航、`wx.loadFontFace` 本地字体、分包）。

## 结构

- 主包：首屏即界面稿的输入页 `pages/input/input`（产品名、标语「以旧文，寄此刻心意」、输入与「寻句」），以及通用组件、Noto Serif SC 子集 woff、PNG 纸纹与远山。输入页会预加载检索分包。
- 分包 `packageSearch`：精简语料、检索与挑选逻辑、纯 JS jieba 词典与 HMM 表、结果页。检索在本地运行，**不使用** `wx.request`，也**不使用** web-view（个人主体小程序无法使用 web-view）。

每个包的源文件合计应 ≤ 2MB。`scripts/`、各类 README、`DESIGN.md`、`fonts/subset-chars.txt`、`assets/paper-fibers.svg` 已从上传包中忽略。

## 界面

视觉与交互以 `/workspace/shiwen/design/miniprogram/` 及 `DESIGN.md` 为准（输入、加载横线、结果诗笺与释义/出处、无结果态）。检索失败与无结果是两种状态，失败文案为「这一回，检索没有成功」。

诗句、产品名、印文、无结果标题使用 Noto Serif SC 子集（按正式语料原文、篇名与界面用字重建）。释义、出处与输入框使用系统黑体。子集未覆盖的罕用字回退系统宋体。

## 重新打包（可选）

```
python3 /workspace/shiwen/miniprogram/scripts/build_data.py
python3 /workspace/shiwen/miniprogram/scripts/build_font.py
```

只读写本目录下的精简副本与字体子集，不会改动 `/workspace/shiwen/corpus/` 或现网服务。
