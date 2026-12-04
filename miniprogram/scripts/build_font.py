#!/usr/bin/env python3
"""Rebuild the Noto Serif SC woff subset for verse lines, titles, and UI.

Reads the official corpus only; does not modify it. Missing glyphs (rare
extension characters not in Noto Serif CJK SC) are left out and will fall
back to the system Song font at runtime.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORPUS = Path(__file__).resolve().parents[2] / "corpus" / "corpus.json"
SRC = Path("/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc")
SC_FONT_NUMBER = 2
CHARS_OUT = ROOT / "fonts" / "subset-chars.txt"
WOFF_OUT = ROOT / "fonts" / "NotoSerifSC-Subset.woff"

UI_STRINGS = """
寄意
以旧文，寄此刻心意
写下此刻的心情，或想说的话
先写下一点心意
寻句
示例
思念愁释然
正在旧文中寻句
取消
返回
就「」寻得句
按相关度排列
较贴切
释义
出处
这一回，旧文里没有寻到贴切的句子
不妨换个词，或把心意说得再具体一些。
返回输入
或试试
这一回，检索没有成功
请稍后再试，或返回后再寻一次。
零一二三四五六七八九十
0123456789
《》〈〉「」『』（）()[]【】·•—－、，。！？；：,.!?;:…—–
"""


def collect_chars() -> str:
    chars: set[str] = set()
    data = json.loads(CORPUS.read_text(encoding="utf-8"))
    for entry in data:
        chars.update(str(entry.get("original") or ""))
        chars.update(str(entry.get("title") or ""))
    chars.update(UI_STRINGS)
    chars.difference_update({"\n", "\r", "\t"})
    return "".join(sorted(chars, key=lambda ch: (0 if ord(ch) < 128 else 1, ord(ch))))


def set_family_name(path: Path) -> None:
    from fontTools.ttLib import TTFont

    font = TTFont(str(path))
    for rec in font["name"].names:
        if rec.nameID in (1, 4, 16):
            rec.string = "Noto Serif SC"
        elif rec.nameID == 2 or rec.nameID == 17:
            rec.string = "Regular"
        elif rec.nameID == 6:
            rec.string = "NotoSerifSC-Subset"
        elif rec.nameID == 3:
            rec.string = "NotoSerifSC-Subset;corpus-ui"
    font.save(str(path))


def main() -> int:
    if not CORPUS.is_file():
        print("official corpus not found:", CORPUS, file=sys.stderr)
        return 1
    if not SRC.is_file():
        print("Noto Serif CJK source not found:", SRC, file=sys.stderr)
        return 1
    text = collect_chars()
    CHARS_OUT.parent.mkdir(parents=True, exist_ok=True)
    CHARS_OUT.write_text(text, encoding="utf-8")
    cmd = [
        "pyftsubset",
        str(SRC),
        f"--font-number={SC_FONT_NUMBER}",
        f"--text-file={CHARS_OUT}",
        "--flavor=woff",
        f"--output-file={WOFF_OUT}",
        "--notdef-glyph",
        "--no-hinting",
        "--layout-features=",
    ]
    subprocess.check_call(cmd)
    set_family_name(WOFF_OUT)
    print(f"wrote {CHARS_OUT} ({len(text)} chars)")
    print(f"wrote {WOFF_OUT} ({WOFF_OUT.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
