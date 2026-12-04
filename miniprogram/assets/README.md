# 纹理资源

运行时只用 PNG，不用 SVG 滤镜。

| 文件 | 尺寸 | 大小 | 用途 |
| --- | --- | --- | --- |
| `paper-grain.png` | 480×480，透明 | 69 648 B | 默认纸纹。由网页 `design/assets/paper-grain.svg` 在 3 倍画布栅格化后压缩：不规则短纤维 + 已烘焙的 feTurbulence。墨色统一为 `#2C2925` 系，近零透明度像素已剔除。 |
| `landscape.png` | 1125×540，透明 | 10 234 B | 底部淡景。由网页 `landscape.svg` 栅格化，保持透明，不垫纸色。 |
| `paper-fibers.png` | 720×720，透明 | 46 440 B | 可选更轻的纸纹（仅纤维、无噪声）。默认样式未引用。 |
| `paper-fibers.svg` | 240 单位 tile | 20 824 B | 无 `feTurbulence` 的纤维路径存档，运行时不要引用。 |

网页侧的纸纹与远山 SVG 在仓库 `app/static/assets/`，小程序运行时仍只用本目录的 PNG。
