# 字体说明

本目录只放 **Noto Serif SC Regular** 的子集，供诗句、产品名、印文、无结果标题使用。

子集字符表按正式语料的原文、篇名，以及界面用字重建（见 `subset-chars.txt`，上传时已忽略）。释义、出处、输入框不走此字体，仍用系统黑体。源字体为系统里的 Noto Serif CJK SC。源字库未收录的极罕用字（目前 3 个扩展汉字）不会进入子集，运行时回退系统宋体。

重新生成：

```
python3 /workspace/shiwen/miniprogram/scripts/build_font.py
```

| 文件 | 用途 |
| --- | --- |
| `NotoSerifSC-Subset.woff` | 主包运行时字体。微信对 woff 的支持比 woff2 稳妥。不要打包 woff2 或 Noto Sans。 |
| `subset-chars.txt` | 字符表（不进入上传包）。 |

界面、释义、输入一律走系统无衬线（iOS：PingFang SC；Android：常见为源黑体 / 微软雅黑 / Noto Sans CJK），避免输入缺字。

Noto CJK 为 SIL Open Font License，可在小程序中嵌入；不要引入完整字库。
