#!/usr/bin/env python3
"""Generate light ice-blue NSIS Windows installer BMP assets and preview PNGs.

Renders crisp high-DPI HTML/SVG artwork via WeasyPrint + PyMuPDF and exports
uncompressed 24-bit bottom-up Windows BMP files under src-tauri/installer/.
"""

from __future__ import annotations

import base64
import html
import io
from pathlib import Path
import sys
from PIL import Image
import pymupdf
import weasyprint


SCRIPT_DIR = Path(__file__).resolve().parent
TAURI_APP_DIR = SCRIPT_DIR.parent
INSTALLER_DIR = TAURI_APP_DIR / "src-tauri" / "installer"
ICON_PATH = TAURI_APP_DIR / "src-tauri" / "icons" / "icon.png"

FONT_STACK = (
    '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", '
    '"Microsoft YaHei", "Noto Sans CJK SC", "Segoe UI", system-ui, sans-serif'
)


def load_icon_data_uri() -> str:
    raw = ICON_PATH.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/png;base64,{b64}"


def render_html_to_image(markup: str, width: int, height: int, supersample: int = 2) -> Image.Image:
    scale = max(1, supersample)
    render_w = width * scale
    render_h = height * scale
    full_html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
@page {{
  size: {width}px {height}px;
  margin: 0;
}}
* {{
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}}
html, body {{
  width: {width}px;
  height: {height}px;
  overflow: hidden;
  font-family: {FONT_STACK};
  -webkit-font-smoothing: antialiased;
}}
</style>
</head>
<body>
{markup}
</body>
</html>"""
    pdf_bytes = weasyprint.HTML(string=full_html).write_pdf()
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        page = doc[0]
        zoom = (96.0 / 72.0) * scale
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    finally:
        doc.close()
    if img.size != (width, height):
        img = img.resize((width, height), Image.Resampling.LANCZOS)
    return img


def save_bmp(img: Image.Image, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGB").save(target, format="BMP")


def blend_edge_to_color(img: Image.Image, edge: str, band_px: int, target_rgb: tuple[int, int, int]) -> Image.Image:
    """Smoothly blend the outermost rows/corners to an exact target RGB color."""
    out = img.convert("RGB").copy()
    w, h = out.size
    px = out.load()
    tr, tg, tb = target_rgb
    if edge == "bottom":
        for y in range(max(0, h - band_px), h):
            t = (y - (h - band_px) + 1) / float(band_px)
            t = t * t * (3.0 - 2.0 * t)
            for x in range(w):
                r, g, b = px[x, y]
                px[x, y] = (
                    round(r * (1.0 - t) + tr * t),
                    round(g * (1.0 - t) + tg * t),
                    round(b * (1.0 - t) + tb * t),
                )
    elif edge == "top_corners":
        corner_w = min(220, w // 4)
        corner_h = min(68, h // 3)
        for y in range(corner_h):
            ty = 1.0 - (y / float(corner_h))
            for x in range(corner_w):
                tx = 1.0 - (x / float(corner_w))
                t = (tx * ty)
                for cx in (x, w - 1 - x):
                    r, g, b = px[cx, y]
                    px[cx, y] = (
                        round(r * (1.0 - t) + tr * t),
                        round(g * (1.0 - t) + tg * t),
                        round(b * (1.0 - t) + tb * t),
                    )
    return out


def snap_button_outer_bg(img: Image.Image, target_rgb: tuple[int, int, int]) -> Image.Image:
    """Ensure light background pixels outside the blue button pill match target_rgb bit-for-bit."""
    out = img.convert("RGB").copy()
    w, h = out.size
    px = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if r > 225 and g > 230 and b > 240:
                px[x, y] = target_rgb
    return out


def silk_backdrop_svg(width: int, height: int, bottom_hex: str, top_corner_hex: str = "#EFF6FF") -> str:
    return f"""
<svg viewBox="0 0 {width} {height}" width="{width}" height="{height}"
     xmlns="http://www.w3.org/2000/svg"
     style="position:absolute;inset:0;width:100%;height:100%;display:block;">
  <defs>
    <linearGradient id="skyBase" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{top_corner_hex}"/>
      <stop offset="48%" stop-color="#E4EFFD"/>
      <stop offset="100%" stop-color="#D7E8FE"/>
    </linearGradient>
    <radialGradient id="topLeftSoft" cx="0%" cy="0%" r="48%">
      <stop offset="0%" stop-color="{top_corner_hex}" stop-opacity="1"/>
      <stop offset="55%" stop-color="{top_corner_hex}" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="{top_corner_hex}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="topRightSoft" cx="100%" cy="0%" r="46%">
      <stop offset="0%" stop-color="{top_corner_hex}" stop-opacity="1"/>
      <stop offset="58%" stop-color="{top_corner_hex}" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="{top_corner_hex}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="silkWaveA" x1="0%" y1="10%" x2="92%" y2="95%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.72"/>
      <stop offset="50%" stop-color="#DCEBFF" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#BDD7FC" stop-opacity="0.65"/>
    </linearGradient>
    <linearGradient id="silkWaveB" x1="15%" y1="0%" x2="100%" y2="90%">
      <stop offset="0%" stop-color="#F8FBFF" stop-opacity="0.85"/>
      <stop offset="65%" stop-color="#CFE2FD" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="bottomFade" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="{bottom_hex}" stop-opacity="0"/>
      <stop offset="58%" stop-color="{bottom_hex}" stop-opacity="0.68"/>
      <stop offset="100%" stop-color="{bottom_hex}" stop-opacity="1"/>
    </linearGradient>
  </defs>
  <rect width="{width}" height="{height}" fill="url(#skyBase)"/>
  <path d="M -80,{height*0.18:.1f} C {width*0.24:.1f},{-height*0.12:.1f} {width*0.58:.1f},{height*0.86:.1f} {width*1.08:.1f},{height*0.42:.1f} L {width*1.08:.1f},{height} L -80,{height} Z"
        fill="url(#silkWaveA)"/>
  <path d="M {width*0.14:.1f},0 C {width*0.42:.1f},{height*0.58:.1f} {width*0.72:.1f},{height*0.16:.1f} {width*1.08:.1f},{height*0.66:.1f} L {width*1.08:.1f},0 Z"
        fill="url(#silkWaveB)"/>
  <path d="M -40,{height*0.64:.1f} Q {width*0.42:.1f},{height*0.30:.1f} {width*1.04:.1f},{height*0.78:.1f}"
        fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-opacity="0.72"/>
  <path d="M {width*0.22:.1f},-16 Q {width*0.58:.1f},{height*0.54:.1f} {width*0.98:.1f},{height*0.18:.1f}"
        fill="none" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.58"/>
  <rect width="{width}" height="{height}" fill="url(#topLeftSoft)"/>
  <rect width="{width}" height="{height}" fill="url(#topRightSoft)"/>
  <rect x="0" y="{max(0, height - 68)}" width="{width}" height="68" fill="url(#bottomFade)"/>
</svg>"""


def sculptural_emblem_svg(icon_uri: str, checkmark: bool = False) -> str:
    badge = ""
    if checkmark:
        badge = """
    <g transform="translate(268, 224)">
      <circle cx="0" cy="0" r="34" fill="#12B886" stroke="#FFFFFF" stroke-width="6"/>
      <path d="M -13,1 L -4,10 L 15,-10" fill="none" stroke="#FFFFFF"
            stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
    </g>"""
    return f"""
<svg viewBox="0 0 380 340" width="380" height="340" xmlns="http://www.w3.org/2000/svg"
     style="display:block;overflow:visible;">
  <defs>
    <radialGradient id="aura" cx="52%" cy="48%" r="48%">
      <stop offset="0%" stop-color="#3B8BFF" stop-opacity="0.30"/>
      <stop offset="55%" stop-color="#58B6FF" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#58B6FF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ribbonOne" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="#5CE1FF"/>
      <stop offset="48%" stop-color="#2979FF"/>
      <stop offset="100%" stop-color="#1A53E8"/>
    </linearGradient>
    <linearGradient id="ribbonTwo" x1="0%" y1="90%" x2="95%" y2="10%">
      <stop offset="0%" stop-color="#80D8FF" stop-opacity="0.92"/>
      <stop offset="55%" stop-color="#3A86FF" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#C9EEFF" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="ribbonShadow" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1E5AE0" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#1E5AE0" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="iconRoundedClip">
      <rect x="96" y="76" width="184" height="184" rx="44"/>
    </clipPath>
  </defs>

  <circle cx="192" cy="172" r="158" fill="url(#aura)"/>

  <!-- Ambient floor shadow -->
  <ellipse cx="192" cy="284" rx="112" ry="18" fill="url(#ribbonShadow)"/>

  <!-- Translucent glass swooshes echoing the cobalt/cyan ribbon curves -->
  <path d="M 48,96 C 122,42 288,36 332,126 C 362,188 292,292 184,296 C 102,299 58,238 96,174"
        fill="none" stroke="url(#ribbonShadow)" stroke-width="24" stroke-linecap="round"/>
  <path d="M 46,88 C 122,34 292,28 334,118 C 364,182 292,284 182,288 C 100,291 56,230 96,166"
        fill="none" stroke="url(#ribbonOne)" stroke-width="14" stroke-linecap="round"/>
  <path d="M 68,246 C 16,184 56,64 166,46 C 254,32 340,94 316,186"
        fill="none" stroke="url(#ribbonTwo)" stroke-width="9" stroke-linecap="round"/>
  <path d="M 74,90 C 138,44 274,40 318,112"
        fill="none" stroke="#FFFFFF" stroke-width="3" stroke-opacity="0.72" stroke-linecap="round"/>

  <!-- Soft outer tile glow + crisp BoxPlayer app icon -->
  <rect x="92" y="72" width="192" height="192" rx="46" fill="#FFFFFF" fill-opacity="0.72"/>
  <rect x="96" y="76" width="184" height="184" rx="44" fill="#FFFFFF"/>
  <image href="{icon_uri}" x="96" y="76" width="184" height="184" clip-path="url(#iconRoundedClip)"/>
  <rect x="96" y="76" width="184" height="184" rx="44" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-opacity="0.88"/>
  {badge}
</svg>"""


def make_express_hero_markup(title: str, subtitle: str, icon_uri: str, checkmark: bool = False) -> str:
    w, h = 1280, 520
    backdrop = silk_backdrop_svg(w, h, bottom_hex="#FFFFFF")
    emblem = sculptural_emblem_svg(icon_uri, checkmark=checkmark)
    return f"""
<div style="position:relative;width:{w}px;height:{h}px;background:#FFFFFF;overflow:hidden;">
  {backdrop}
  <div style="position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;
              width:100%;height:100%;padding:28px 66px 24px 86px;">
    <div style="max-width:650px;padding-bottom:14px;">
      <div style="font-size:66px;font-weight:700;color:#18202C;line-height:1.14;letter-spacing:-0.8px;">
        {html.escape(title)}
      </div>
      <div style="margin-top:16px;font-size:32px;font-weight:400;color:#6B778C;line-height:1.35;">
        {html.escape(subtitle)}
      </div>
    </div>
    <div style="width:390px;height:345px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
      {emblem}
    </div>
  </div>
</div>"""


def make_custom_hero_markup(title: str, icon_uri: str) -> str:
    w, h = 1280, 360
    backdrop = silk_backdrop_svg(w, h, bottom_hex="#F2F7FF")
    return f"""
<div style="position:relative;width:{w}px;height:{h}px;background:#F2F7FF;overflow:hidden;">
  {backdrop}
  <div style="position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;
              justify-content:center;width:100%;height:100%;padding-top:16px;">
    <div style="position:relative;width:142px;height:142px;display:flex;align-items:center;justify-content:center;">
      <div style="position:absolute;inset:-14px;border-radius:999px;
                  background:radial-gradient(circle, rgba(41,121,255,0.22) 0%, rgba(41,121,255,0) 72%);"></div>
      <div style="position:relative;width:124px;height:124px;border-radius:28px;background:#FFFFFF;
                  padding:0;box-shadow:0 16px 34px rgba(36,92,188,0.18), 0 2px 8px rgba(24,32,44,0.08);
                  overflow:hidden;border:2px solid rgba(255,255,255,0.92);">
        <img src="{icon_uri}" style="width:120px;height:120px;display:block;border-radius:26px;"/>
      </div>
    </div>
    <div style="margin-top:18px;font-size:48px;font-weight:700;color:#18202C;line-height:1.16;letter-spacing:-0.5px;">
      {html.escape(title)}
    </div>
  </div>
</div>"""


def make_button_markup(label: str, outer_bg: str, font_size: int = 34) -> str:
    w, h = 540, 104
    return f"""
<div style="width:{w}px;height:{h}px;background:{outer_bg};display:flex;align-items:center;justify-content:center;">
  <div style="width:{w}px;height:{h}px;border-radius:20px;
              background:linear-gradient(180deg, #3888FF 0%, #2979FF 55%, #1E6AF5 100%);
              display:flex;align-items:center;justify-content:center;
              border:1px solid #2470EE;">
    <span style="font-size:{font_size}px;font-weight:600;color:#FFFFFF;letter-spacing:0.6px;line-height:1;">
      {html.escape(label)}
    </span>
  </div>
</div>"""


def make_folder_button_markup() -> str:
    w, h = 72, 60
    return f"""
<div style="width:{w}px;height:{h}px;background:#FFFFFF;display:flex;align-items:center;justify-content:center;">
  <svg width="38" height="32" viewBox="0 0 24 20" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M2.5 4.2C2.5 3.1 3.4 2.2 4.5 2.2H9.2L11.2 4.5H19.5C20.6 4.5 21.5 5.4 21.5 6.5V15.8C21.5 16.9 20.6 17.8 19.5 17.8H4.5C3.4 17.8 2.5 16.9 2.5 15.8V4.2Z"
          stroke="#6B778C" stroke-width="1.75" stroke-linejoin="round"/>
  </svg>
</div>"""


def make_header_markup(icon_uri: str) -> str:
    w, h = 150, 57
    return f"""
<div style="width:{w}px;height:{h}px;background:linear-gradient(135deg, #EFF6FF 0%, #FFFFFF 100%);
            display:flex;align-items:center;justify-content:flex-end;padding-right:10px;
            border-bottom:1px solid #E5EEF9;">
  <img src="{icon_uri}" style="width:36px;height:36px;border-radius:8px;display:block;"/>
</div>"""


def img_data_uri(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def make_window_preview_markup(
    *,
    width: int,
    height: int,
    hero_img: Image.Image,
    hero_h: int,
    lower_bg: str,
    lower_html: str,
    show_back: bool = False,
    back_label: str = "‹ 返回",
) -> str:
    back_html = (
        f'<div style="position:absolute;left:28px;top:16px;z-index:10;font-size:20px;color:#6B778C;font-weight:500;white-space:nowrap;">{html.escape(back_label)}</div>'
        if show_back
        else ""
    )
    return f"""
<div style="width:{width}px;height:{height}px;background:#DCE4F0;padding:40px;">
  <div style="position:relative;width:1280px;height:792px;border-radius:20px;overflow:hidden;
              background:{lower_bg};">
    <img src="{img_data_uri(hero_img)}" style="width:1280px;height:{hero_h}px;display:block;"/>
    {back_html}
    <div style="position:absolute;right:34px;top:14px;z-index:10;font-size:24px;color:#6B778C;font-weight:400;white-space:nowrap;">
      <span style="display:inline-block;margin-right:26px;">−</span><span style="display:inline-block;">×</span>
    </div>
    {lower_html}
  </div>
</div>"""


def main() -> int:
    icon_uri = load_icon_data_uri()

    assets: dict[str, tuple[str, int, int, int, tuple[int, int, int] | None, bool]] = {
        "hero-express-zh.bmp": (make_express_hero_markup("BoxPlayer", "全新体验升级", icon_uri, False), 1280, 520, 2, (255, 255, 255), True),
        "hero-express-en.bmp": (make_express_hero_markup("BoxPlayer", "All-new playback experience", icon_uri, False), 1280, 520, 2, (255, 255, 255), True),
        "hero-custom-zh.bmp": (make_custom_hero_markup("BoxPlayer", icon_uri), 1280, 360, 2, (242, 247, 255), True),
        "hero-custom-en.bmp": (make_custom_hero_markup("BoxPlayer", icon_uri), 1280, 360, 2, (242, 247, 255), True),
        "hero-finish-zh.bmp": (make_express_hero_markup("安装完成", "BoxPlayer 已就绪，畅享云端与本地高清影音", icon_uri, True), 1280, 520, 2, (255, 255, 255), True),
        "hero-finish-en.bmp": (make_express_hero_markup("Ready to play", "BoxPlayer is installed and ready to launch", icon_uri, True), 1280, 520, 2, (255, 255, 255), True),
        "btn-express-zh.bmp": (make_button_markup("极速安装", "#FFFFFF"), 540, 104, 2, (255, 255, 255), False),
        "btn-express-en.bmp": (make_button_markup("Express Install", "#FFFFFF", font_size=30), 540, 104, 2, (255, 255, 255), False),
        "btn-install-zh.bmp": (make_button_markup("开始安装", "#F2F7FF"), 540, 104, 2, (242, 247, 255), False),
        "btn-install-en.bmp": (make_button_markup("Install Now", "#F2F7FF", font_size=32), 540, 104, 2, (242, 247, 255), False),
        "btn-launch-zh.bmp": (make_button_markup("立即体验", "#FFFFFF"), 540, 104, 2, (255, 255, 255), False),
        "btn-launch-en.bmp": (make_button_markup("Launch BoxPlayer", "#FFFFFF", font_size=30), 540, 104, 2, (255, 255, 255), False),
        "btn-folder.bmp": (make_folder_button_markup(), 72, 60, 2, (255, 255, 255), False),
        "header.bmp": (make_header_markup(icon_uri), 150, 57, 2, None, False),
    }

    rendered: dict[str, Image.Image] = {}
    for filename, (markup, w, h, ss, exact_bg, is_hero) in assets.items():
        img = render_html_to_image(markup, w, h, supersample=ss)
        if is_hero and exact_bg is not None:
            img = blend_edge_to_color(img, "top_corners", 64, (239, 246, 255))
            img = blend_edge_to_color(img, "bottom", 24, exact_bg)
        elif exact_bg is not None and filename.startswith("btn-"):
            img = snap_button_outer_bg(img, exact_bg)
        save_bmp(img, INSTALLER_DIR / filename)
        rendered[filename] = img
        print(f"Generated {filename}: {img.size}")

    preview_dir = Path(
        "/Users/yunqi/.gemini/antigravity/brain/f3bba0a8-7cab-4191-b004-a3aeb98d3d0d/scratch/installer-preview"
    )
    preview_dir.mkdir(parents=True, exist_ok=True)

    check_svg = (
        '<svg width="24" height="24" viewBox="0 0 24 24" style="display:inline-block;vertical-align:middle;margin-right:8px;">'
        '<rect x="1" y="1" width="22" height="22" rx="5" fill="#2979FF"/>'
        '<path d="M6.5 12.2L10.2 15.8L17.5 8.5" fill="none" stroke="#FFFFFF" stroke-width="2.4" '
        'stroke-linecap="round" stroke-linejoin="round"/></svg>'
    )
    uncheck_svg = (
        '<svg width="24" height="24" viewBox="0 0 24 24" style="display:inline-block;vertical-align:middle;margin-right:8px;">'
        '<rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="#FFFFFF" stroke="#D5E1F2" stroke-width="1.8"/></svg>'
    )

    def express_footer(btn_key: str, agree_prefix: str, terms: str, conj: str, privacy: str, custom_txt: str) -> str:
        return f"""
<div style="position:relative;height:272px;background:#FFFFFF;padding:42px 36px 26px 36px;">
  <div style="text-align:center;">
    <img src="{img_data_uri(rendered[btn_key])}" style="width:524px;height:100px;display:inline-block;"/>
  </div>
  <div style="position:absolute;left:36px;right:36px;bottom:26px;font-size:21px;color:#6B778C;white-space:nowrap;">
    <div style="float:left;white-space:nowrap;">
      {check_svg}<span style="vertical-align:middle;">{html.escape(agree_prefix)} </span><span style="color:#2979FF;vertical-align:middle;">{html.escape(terms)}</span><span style="vertical-align:middle;"> {html.escape(conj)} </span><span style="color:#2979FF;vertical-align:middle;">{html.escape(privacy)}</span>
    </div>
    <div style="float:right;white-space:nowrap;color:#6B778C;line-height:24px;">{html.escape(custom_txt)}</div>
  </div>
</div>"""

    custom_lower = f"""
<div style="position:relative;height:432px;background:#F2F7FF;padding:18px 128px 34px 128px;text-align:center;">
  <img src="{img_data_uri(rendered['btn-install-zh.bmp'])}" style="width:524px;height:100px;display:inline-block;"/>
  <div style="margin:42px auto 0 auto;width:1024px;height:78px;background:#FFFFFF;border:2px solid #D5E1F2;border-radius:14px;
              padding:16px 20px 16px 28px;text-align:left;position:relative;">
    <span style="font-size:24px;color:#18202C;line-height:42px;font-family:'Segoe UI', sans-serif;white-space:nowrap;">C:\\Program Files\\BoxPlayer</span>
    <img src="{img_data_uri(rendered['btn-folder.bmp'])}" style="position:absolute;right:18px;top:14px;width:56px;height:46px;display:block;"/>
  </div>
  <div style="margin-top:58px;font-size:21px;color:#6B778C;white-space:nowrap;text-align:center;">
    <span style="display:inline-block;margin-right:42px;white-space:nowrap;">{check_svg}<span style="vertical-align:middle;">同意</span><span style="color:#2979FF;vertical-align:middle;">《用户许可协议》</span></span>
    <span style="display:inline-block;margin-right:42px;white-space:nowrap;">{check_svg}<span style="vertical-align:middle;">创建桌面快捷方式</span></span>
    <span style="display:inline-block;white-space:nowrap;">{uncheck_svg}<span style="vertical-align:middle;">加入开机自启</span></span>
  </div>
</div>"""

    finish_lower = f"""
<div style="position:relative;height:272px;background:#FFFFFF;padding:42px 36px 26px 36px;">
  <div style="text-align:center;">
    <img src="{img_data_uri(rendered['btn-launch-zh.bmp'])}" style="width:524px;height:100px;display:inline-block;"/>
  </div>
  <div style="position:absolute;right:36px;bottom:26px;font-size:21px;color:#6B778C;white-space:nowrap;">
    <span>完成并关闭</span>
  </div>
</div>"""

    previews = {
        "preview-express-zh.png": make_window_preview_markup(
            width=1360,
            height=872,
            hero_img=rendered["hero-express-zh.bmp"],
            hero_h=520,
            lower_bg="#FFFFFF",
            lower_html=express_footer("btn-express-zh.bmp", "同意", "《用户许可协议》", "及", "《隐私政策》", "自定义安装 >"),
        ),
        "preview-express-en.png": make_window_preview_markup(
            width=1360,
            height=872,
            hero_img=rendered["hero-express-en.bmp"],
            hero_h=520,
            lower_bg="#FFFFFF",
            lower_html=express_footer("btn-express-en.bmp", "Agree to", "Terms of Use", "&", "Privacy Policy", "Custom Install >"),
        ),
        "preview-custom-zh.png": make_window_preview_markup(
            width=1360,
            height=872,
            hero_img=rendered["hero-custom-zh.bmp"],
            hero_h=360,
            lower_bg="#F2F7FF",
            lower_html=custom_lower,
            show_back=True,
            back_label="‹ 返回",
        ),
        "preview-finish-zh.png": make_window_preview_markup(
            width=1360,
            height=872,
            hero_img=rendered["hero-finish-zh.bmp"],
            hero_h=520,
            lower_bg="#FFFFFF",
            lower_html=finish_lower,
        ),
    }

    for name, markup in previews.items():
        pimg = render_html_to_image(markup, 1360, 872, supersample=1)
        out = preview_dir / name
        pimg.save(out, format="PNG")
        print(f"Preview {out}: {pimg.size}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
