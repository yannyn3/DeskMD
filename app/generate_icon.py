"""生成高颜值 DeskMD 专属图标（icon.ico 多尺寸 + icon.png 512px + icon.svg）。"""
from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"


def generate() -> None:
    size = 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # 1. 圆角渐变底板（深钴蓝 -> 科技青蓝，现代独立软件审美）
    pad = 56
    radius = 220
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grad)
    c1 = (29, 78, 216)   # #1D4ED8
    c2 = (6, 182, 212)   # #06B6D4
    for y in range(pad, size - pad):
        t = (y - pad) / max(1, (size - 2 * pad))
        r = int(c1[0] + (c2[0] - c1[0]) * t)
        g = int(c1[1] + (c2[1] - c1[1]) * t)
        b = int(c1[2] + (c2[2] - c1[2]) * t)
        gdraw.line([(pad, y), (size - pad, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)

    # 2. 顶部柔和玻璃高光
    hl = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    hdraw = ImageDraw.Draw(hl)
    hdraw.ellipse([pad - 120, pad - 240, size - pad + 120, int(size * 0.52)], fill=(255, 255, 255, 34))
    img = Image.alpha_composite(img, Image.composite(hl, Image.new("RGBA", (size, size), (0, 0, 0, 0)), mask))

    draw = ImageDraw.Draw(img)

    # 3. 中央洁白卡片纸张轮廓
    card_l, card_t, card_r, card_b = 205, 195, 819, 829
    draw.rounded_rectangle([card_l, card_t, card_r, card_b], radius=76, fill=(255, 255, 255, 245))

    # 4. 醒目深钴蓝「M」几何矢量图形（Markdown 标志性设计）
    ink = (24, 58, 168, 255)
    accent = (14, 165, 233, 255)
    stroke = 64
    # M 左侧竖线
    draw.rounded_rectangle([292, 340, 292 + stroke, 685], radius=24, fill=ink)
    # M 右侧竖线
    draw.rounded_rectangle([540, 340, 540 + stroke, 685], radius=24, fill=ink)
    # M 中间 V 字折臂
    draw.polygon([(296, 368), (354, 340), (470, 500), (448, 560)], fill=ink)
    draw.polygon([(600, 368), (542, 340), (426, 500), (448, 560)], fill=ink)
    # 右侧向下箭头（Markdown ↓ 标志，亮青蓝点缀）
    ax = 696
    draw.rounded_rectangle([ax - 28, 345, ax + 28, 580], radius=20, fill=accent)
    draw.polygon([(ax - 76, 548), (ax + 76, 548), (ax, 678)], fill=accent)

    # 5. 保存多尺寸 ICO + 高清 PNG
    png_512 = img.resize((512, 512), Image.Resampling.LANCZOS)
    png_512.save(WEB_DIR / "icon.png", format="PNG")
    img.save(
        WEB_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # 6. 同时输出干净 SVG（供 macOS / 网页复用）
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1D4ED8"/>
      <stop offset="100%" stop-color="#06B6D4"/>
    </linearGradient>
  </defs>
  <rect x="14" y="14" width="228" height="228" rx="56" fill="url(#bg)"/>
  <rect x="50" y="48" width="156" height="160" rx="20" fill="#FFFFFF" fill-opacity="0.96"/>
  <path d="M74 172V86h16l22 36 22-36h16v86h-16v-56l-22 35-22-35v56H74z" fill="#183AA8"/>
  <path d="M168 88h14v56h15l-22 30-22-30h15V88z" fill="#0EA5E9"/>
</svg>
"""
    (WEB_DIR / "icon.svg").write_text(svg, encoding="utf-8")
    print(f"ICONS_GENERATED: {WEB_DIR / 'icon.ico'}, {WEB_DIR / 'icon.png'}")


if __name__ == "__main__":
    generate()
