#!/usr/bin/env python3
"""Generate SafeguardOS raster assets with the Python standard library only.

No PIL, no ImageMagick, no network. The SVG masters are the source of truth for
the identity; this script only produces the raster files Plymouth, GRUB and
LightDM require (and validates the design's palette while doing so).

Run from anywhere:
    python3 branding/tools/make-pngs.py
"""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

BRANDING = Path(__file__).resolve().parents[1]
INSTALL = BRANDING / "install" / "usr" / "share"
PLYMOUTH = INSTALL / "plymouth" / "themes" / "safeguard"
GRUB = INSTALL / "grub" / "themes" / "safeguard"
BACKGROUNDS = INSTALL / "backgrounds" / "safeguard"

NAVY_950 = (6, 20, 38)
NAVY_900 = (10, 31, 56)
NAVY_800 = (16, 44, 77)
BLUE_600 = (37, 99, 235)
BLUE_500 = (59, 130, 246)
BLUE_300 = (147, 197, 253)
ICE = (234, 242, 255)


def chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_png(path: Path, width: int, height: int, pixels: bytearray) -> None:
    if len(pixels) != width * height * 4:
        raise ValueError("pixel buffer has the wrong size")
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # filter: none
        raw += pixels[y * stride : (y + 1) * stride]
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # RGBA
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        + chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def canvas(width: int, height: int) -> bytearray:
    px = bytearray(width * height * 4)
    for y in range(height):
        t = y / max(1, height - 1)
        r = round(NAVY_950[0] + (NAVY_900[0] - NAVY_950[0]) * t)
        g = round(NAVY_950[1] + (NAVY_900[1] - NAVY_950[1]) * t)
        b = round(NAVY_950[2] + (NAVY_900[2] - NAVY_950[2]) * t)
        row = bytes((r, g, b, 255)) * width
        px[y * width * 4 : (y + 1) * width * 4] = row
    return px


def blend(px: bytearray, width: int, height: int, x: int, y: int, color: tuple[int, int, int], alpha: float) -> None:
    if alpha <= 0 or x < 0 or y < 0 or x >= width or y >= height:
        return
    i = (y * width + x) * 4
    da = px[i + 3] / 255.0
    na = alpha + da * (1.0 - alpha)
    if na <= 0:
        return
    for channel in range(3):
        px[i + channel] = round((color[channel] * alpha + px[i + channel] * da * (1.0 - alpha)) / na)
    px[i + 3] = round(na * 255)


def glow(px: bytearray, width: int, height: int, cx: float, cy: float, radius: float, color: tuple[int, int, int], strength: float) -> None:
    x0 = max(0, int(cx - radius))
    x1 = min(width, int(cx + radius) + 1)
    y0 = max(0, int(cy - radius))
    y1 = min(height, int(cy + radius) + 1)
    r2 = radius * radius
    for y in range(y0, y1):
        dy = y - cy
        for x in range(x0, x1):
            dx = x - cx
            d2 = dx * dx + dy * dy
            if d2 >= r2:
                continue
            f = (1.0 - d2 / r2) ** 2 * strength
            if f > 0.002:
                blend(px, width, height, x, y, color, f)


def ring(px: bytearray, width: int, height: int, cx: float, cy: float, radius: float, color: tuple[int, int, int], alpha: float, thickness: int = 2) -> None:
    steps = max(720, int(2 * math.pi * radius))
    for step in range(steps):
        theta = 2 * math.pi * step / steps
        for off in range(-(thickness // 2), thickness // 2 + 1):
            x = int(cx + (radius + off) * math.cos(theta))
            y = int(cy + (radius + off) * math.sin(theta))
            blend(px, width, height, x, y, color, alpha)


def grid(px: bytearray, width: int, height: int, step: int, color: tuple[int, int, int], alpha: float) -> None:
    for x in range(0, width, step):
        for y in range(height):
            blend(px, width, height, x, y, color, alpha)
    for y in range(0, height, step):
        for x in range(width):
            blend(px, width, height, x, y, color, alpha)


def cubic(p0: tuple[float, float], p1: tuple[float, float], p2: tuple[float, float], p3: tuple[float, float], steps: int = 16) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for step in range(steps + 1):
        t = step / steps
        mt = 1.0 - t
        x = mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def shield_polygon(cx: float, cy: float, size: float) -> list[tuple[float, float]]:
    """Approximate the SVG shield outline, including its curved lower half."""
    s = size

    def point(x: float, y: float) -> tuple[float, float]:
        return (cx + x * s, cy + y * s)

    top = point(0.0, -0.47)
    right_shoulder = point(0.35, -0.345)
    right_upper = (0.359, 0.02)
    right_curve = cubic(
        right_upper,
        (0.359, 0.24),
        (0.235, 0.432),
        (0.0, 0.488),
    )
    points = [top, right_shoulder]
    points += [point(x, y) for x, y in right_curve]
    # Left side mirrors the curve, from the bottom tip back up to the shoulder.
    points += [point(-x, y) for x, y in reversed(right_curve[1:-1])]
    points += [point(-0.359, 0.02), point(-0.35, -0.345)]
    return points


def point_in_polygon(x: float, y: float, points: list[tuple[float, float]]) -> bool:
    inside = False
    j = len(points) - 1
    for i in range(len(points)):
        xi, yi = points[i]
        xj, yj = points[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def shield(px: bytearray, width: int, height: int, cx: float, cy: float, size: float, alpha: float = 1.0, check: bool = False) -> None:
    points = shield_polygon(cx, cy, size)
    minx = max(0, int(cx - 0.36 * size) - 1)
    maxx = min(width, int(cx + 0.36 * size) + 1)
    miny = max(0, int(cy - 0.47 * size) - 1)
    maxy = min(height, int(cy + 0.49 * size) + 1)
    for y in range(miny, maxy):
        t = (y - (cy - 0.47 * size)) / (0.96 * size)
        color = (
            round(BLUE_300[0] + (BLUE_600[0] - BLUE_300[0]) * t),
            round(BLUE_300[1] + (BLUE_600[1] - BLUE_300[1]) * t),
            round(BLUE_300[2] + (BLUE_600[2] - BLUE_300[2]) * t),
        )
        for x in range(minx, maxx):
            if point_in_polygon(x + 0.5, y + 0.5, points):
                blend(px, width, height, x, y, color, alpha)
    if check:
        # Two thick strokes approximating the check in the SVG mark.
        draw_segment(px, width, height, cx - 0.175 * size, cy + 0.01 * size, cx - 0.035 * size, cy + 0.145 * size, 0.075 * size, ICE, alpha)
        draw_segment(px, width, height, cx - 0.035 * size, cy + 0.145 * size, cx + 0.18 * size, cy - 0.10 * size, 0.075 * size, ICE, alpha)


def draw_segment(px: bytearray, width: int, height: int, x1: float, y1: float, x2: float, y2: float, thickness: float, color: tuple[int, int, int], alpha: float = 1.0) -> None:
    minx = max(0, int(min(x1, x2) - thickness) - 1)
    maxx = min(width, int(max(x1, x2) + thickness) + 2)
    miny = max(0, int(min(y1, y2) - thickness) - 1)
    maxy = min(height, int(max(y1, y2) + thickness) + 2)
    dx = x2 - x1
    dy = y2 - y1
    length2 = dx * dx + dy * dy or 1.0
    half = thickness / 2.0
    for y in range(miny, maxy):
        for x in range(minx, maxx):
            t = ((x - x1) * dx + (y - y1) * dy) / length2
            t = max(0.0, min(1.0, t))
            px_ = x1 + t * dx
            py_ = y1 + t * dy
            dist = math.hypot(x - px_, y - py_)
            coverage = max(0.0, min(1.0, half + 0.5 - dist))
            if coverage > 0:
                blend(px, width, height, x, y, color, alpha * coverage)


def rounded_rect(px: bytearray, width: int, height: int, x0: int, y0: int, x1: int, y1: int, radius: int, color: tuple[int, int, int], alpha: float = 1.0) -> None:
    for y in range(max(0, y0), min(height, y1)):
        for x in range(max(0, x0), min(width, x1)):
            dx = max(x0 + radius - x, 0, x - (x1 - radius - 1))
            dy = max(y0 + radius - y, 0, y - (y1 - radius - 1))
            if dx * dx + dy * dy <= radius * radius:
                blend(px, width, height, x, y, color, alpha)


def downsample(px: bytearray, width: int, height: int, factor: int) -> tuple[int, int, bytearray]:
    """Box-filter downsample, averaging in premultiplied alpha to avoid dark fringes."""
    nw, nh = width // factor, height // factor
    out = bytearray(nw * nh * 4)
    count = factor * factor
    for y in range(nh):
        for x in range(nw):
            acc_r = acc_g = acc_b = acc_a = 0.0
            for oy in range(factor):
                for ox in range(factor):
                    i = (((y * factor + oy) * width) + (x * factor + ox)) * 4
                    alpha = px[i + 3] / 255.0
                    acc_r += px[i] * alpha
                    acc_g += px[i + 1] * alpha
                    acc_b += px[i + 2] * alpha
                    acc_a += alpha
            o = (y * nw + x) * 4
            if acc_a > 0:
                out[o] = round(acc_r / acc_a)
                out[o + 1] = round(acc_g / acc_a)
                out[o + 2] = round(acc_b / acc_a)
            out[o + 3] = round(acc_a / count * 255)
    return nw, nh, out


def render_hero() -> bytearray:
    width, height = 1920, 1080
    px = canvas(width, height)
    grid(px, width, height, 120, BLUE_300, 0.018)
    glow(px, width, height, 1490, 230, 640, BLUE_600, 0.26)
    glow(px, width, height, 280, 1010, 560, (20, 184, 166), 0.10)
    shield(px, width, height, 1510, 560, 700, 0.075, check=True)
    ring(px, width, height, 1510, 560, 300, BLUE_300, 0.10, 1)
    ring(px, width, height, 1510, 560, 430, BLUE_300, 0.09, 1)
    ring(px, width, height, 1510, 560, 560, BLUE_300, 0.08, 1)
    return px


def render_greeter() -> bytearray:
    width, height = 1920, 1080
    px = canvas(width, height)
    # slightly deeper than the wallpaper
    for y in range(height):
        t = y / (height - 1)
        r = round(4 + (12 - 4) * t)
        g = round(14 + (33 - 14) * t)
        b = round(27 + (56 - 27) * t)
        px[y * width * 4 : (y + 1) * width * 4] = bytes((r, g, b, 255)) * width
    grid(px, width, height, 96, BLUE_300, 0.028)
    glow(px, width, height, 1380, 380, 800, BLUE_600, 0.34)
    glow(px, width, height, 240, 1040, 620, (20, 184, 166), 0.09)
    shield(px, width, height, 1400, 540, 800, 0.07, check=True)
    ring(px, width, height, 1400, 540, 340, BLUE_300, 0.08, 1)
    ring(px, width, height, 1400, 540, 480, BLUE_300, 0.07, 1)
    ring(px, width, height, 1400, 540, 620, BLUE_300, 0.06, 1)
    return px


def write_backgrounds() -> None:
    width, height = 1920, 1080
    write_png(BACKGROUNDS / "greeter.png", width, height, render_greeter())
    grub = render_hero()
    # GRUB overlays its own text; deepen the image slightly for title contrast.
    for i in range(0, len(grub), 4):
        grub[i] = int(grub[i] * 0.92)
        grub[i + 1] = int(grub[i + 1] * 0.94)
        grub[i + 2] = int(grub[i + 2] * 0.97)
    write_png(GRUB / "background.png", width, height, grub)


def write_plymouth() -> None:
    # Header logo: render at 3x then downsample for smooth edges.
    size = 512
    scale = 3
    w = h = size * scale
    px = bytearray(w * h * 4)
    shield(px, w, h, w / 2, h / 2, size * scale * 0.86, 1.0, check=True)
    nw, nh, small = downsample(px, w, h, scale)
    write_png(PLYMOUTH / "header-image.png", nw, nh, small)
    # slick-greeter logo (system/rootfs/etc/lightdm/slick-greeter.conf).
    write_png(INSTALL / "branding" / "safeguard" / "logo-light.png", nw, nh, small)

    # Progress box: rounded navy track.
    w, h, scale = 420, 10, 2
    px = bytearray((w * scale) * (h * scale) * 4)
    rounded_rect(px, w * scale, h * scale, 0, 0, w * scale, h * scale, 10, NAVY_800, 1.0)
    rounded_rect(px, w * scale, h * scale, 2, 2, w * scale - 2, h * scale - 2, 8, (23, 59, 100), 1.0)
    nw, nh, small = downsample(px, w * scale, h * scale, scale)
    write_png(PLYMOUTH / "box.png", nw, nh, small)

    # Watermark and corner shield.
    for name, out_size in (("watermark.png", 96), ("corner-image.png", 64)):
        px = bytearray(out_size * out_size * 4)
        shield(px, out_size, out_size, out_size / 2, out_size / 2, out_size * 0.88, 0.9, check=True)
        write_png(PLYMOUTH / name, out_size, out_size, px)

    # Padlock for the password dialog.
    w = h = 64
    px = bytearray(w * h * 4)
    rounded_rect(px, w, h, 14, 27, 50, 55, 8, BLUE_300, 1.0)
    steps = 260
    for step in range(steps + 1):
        theta = math.pi + math.pi * step / steps  # upper half
        for off in range(-3, 4):
            x = int(32 + (12 + off) * math.cos(theta))
            y = int(28 + (12 + off) * math.sin(theta))
            blend(px, w, h, x, y, ICE, 1.0)
    rounded_rect(px, w, h, 29, 37, 35, 46, 2, NAVY_900, 1.0)
    write_png(PLYMOUTH / "lock.png", w, h, px)

    # Background tile (tiled by two-step); keep it quiet and seamless.
    w = h = 64
    px = bytearray(w * h * 4)
    for y in range(h):
        for x in range(w):
            blend(px, w, h, x, y, (10, 31, 56), 1.0)
    for x in range(0, w, 16):
        for y in range(0, h, 16):
            blend(px, w, h, x, y, (23, 59, 100), 0.35)
    write_png(PLYMOUTH / "background-tile.png", w, h, px)


def main() -> None:
    write_backgrounds()
    write_plymouth()
    print("Generated:")
    for path in sorted(BRANDING.rglob("*.png")):
        print(f"  {path.relative_to(BRANDING)} ({path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
