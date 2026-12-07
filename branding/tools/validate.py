#!/usr/bin/env python3
"""Validate SafeguardOS identity assets without external tools.

- every SVG parses as XML, has an <svg> root, and references no external content
- every PNG has a valid signature and the expected dimensions/colour type
- no executable/script content is embedded in SVGs
"""
from __future__ import annotations

import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SVG_NS = "{http://www.w3.org/2000/svg}"

EXPECTED_PNGS = {
    "install/usr/share/backgrounds/safeguard/greeter.png": (1920, 1080),
    "install/usr/share/grub/themes/safeguard/background.png": (1920, 1080),
    "install/usr/share/plymouth/themes/safeguard/header-image.png": (512, 512),
    "install/usr/share/plymouth/themes/safeguard/box.png": (420, 10),
    "install/usr/share/plymouth/themes/safeguard/watermark.png": (96, 96),
    "install/usr/share/plymouth/themes/safeguard/corner-image.png": (64, 64),
    "install/usr/share/plymouth/themes/safeguard/lock.png": (64, 64),
    "install/usr/share/plymouth/themes/safeguard/background-tile.png": (64, 64),
    "install/usr/share/branding/safeguard/logo-light.png": (512, 512),
}

errors: list[str] = []
svg_count = 0
png_count = 0

for path in sorted(ROOT.rglob("*.svg")):
    svg_count += 1
    try:
        tree = ET.parse(path)
    except ET.ParseError as exc:
        errors.append(f"{path}: XML parse error: {exc}")
        continue
    root = tree.getroot()
    if root.tag not in (f"{SVG_NS}svg", "svg"):
        errors.append(f"{path}: root element is {root.tag!r}, expected svg")
    if root.get("viewBox") is None:
        errors.append(f"{path}: missing viewBox")
    for element in root.iter():
        if element.tag.endswith("script"):
            errors.append(f"{path}: embedded <script> is not allowed")
        for key, value in element.attrib.items():
            lowered_key = key.lower()
            lowered_value = value.strip().lower()
            if "href" in lowered_key and (
                lowered_value.startswith("http://")
                or lowered_value.startswith("https://")
                or lowered_value.startswith("//")
            ):
                errors.append(f"{path}: external reference {value!r} is not allowed")
            if lowered_key == "style" and "url(http" in lowered_value:
                errors.append(f"{path}: external CSS URL is not allowed")

for path in sorted(ROOT.rglob("*.png")):
    png_count += 1
    data = path.read_bytes()
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        errors.append(f"{path}: invalid PNG signature")
        continue
    if len(data) < 33:
        errors.append(f"{path}: truncated PNG")
        continue
    width, height = struct.unpack(">II", data[16:24])
    bit_depth, color_type = data[24], data[25]
    if bit_depth != 8 or color_type != 6:
        errors.append(f"{path}: expected RGBA8 (bit depth 8, colour type 6), got {bit_depth}/{color_type}")
    rel = str(path.relative_to(ROOT))
    if rel in EXPECTED_PNGS and (width, height) != EXPECTED_PNGS[rel]:
        errors.append(f"{path}: expected {EXPECTED_PNGS[rel]}, got {(width, height)}")

def validate_plymouth() -> None:
    theme = ROOT / "install/usr/share/plymouth/themes/safeguard/safeguard.plymouth"
    if not theme.exists():
        errors.append("missing Plymouth theme configuration")
        return
    import configparser

    cfg = configparser.ConfigParser()
    try:
        cfg.read(theme)
    except configparser.Error as exc:
        errors.append(f"Plymouth config could not be parsed: {exc}")
        return
    for section, keys in {
        "Plymouth Theme": ("Name", "Description", "ModuleName"),
        "two-step": ("ImageDir", "BackgroundStartColor", "BackgroundEndColor"),
    }.items():
        if not cfg.has_section(section):
            errors.append(f"Plymouth config missing [{section}]")
            continue
        for key in keys:
            if not cfg.has_option(section, key):
                errors.append(f"Plymouth config missing {key} in [{section}]")
    image_dir = cfg.get("two-step", "ImageDir", fallback="")
    install_dir = "install/usr/share/plymouth/themes/safeguard"
    if image_dir != "/usr/share/plymouth/themes/safeguard":
        errors.append(f"Plymouth ImageDir is unexpected: {image_dir!r}")
    for asset in ("background-tile.png", "header-image.png", "box.png", "watermark.png", "lock.png", "corner-image.png"):
        if not (ROOT / install_dir / asset).exists():
            errors.append(f"Plymouth theme references missing {asset}")


def validate_grub() -> None:
    theme = ROOT / "install/usr/share/grub/themes/safeguard/theme.txt"
    if not theme.exists():
        errors.append("missing GRUB theme.txt")
        return
    text = theme.read_text()
    if 'desktop-image: "background.png"' not in text:
        errors.append("GRUB theme does not reference background.png")
    if not (theme.parent / "background.png").exists():
        errors.append("GRUB theme background.png is missing")


required = {
    "logo/safeguardos-mark.svg",
    "logo/safeguardos-mark-mono.svg",
    "logo/safeguardos-wordmark.svg",
    "logo/safeguardos-lockup.svg",
    "logo/safeguardos-lockup-reverse.svg",
    "logo/favicon.svg",
    "wallpapers/safeguard-light.svg",
    "wallpapers/safeguard-dark.svg",
    "lightdm/greeter.svg",
    "install/usr/share/plymouth/themes/safeguard/safeguard.plymouth",
    "install/usr/share/grub/themes/safeguard/theme.txt",
}
for rel in sorted(required):
    if not (ROOT / rel).exists():
        errors.append(f"missing required asset: {rel}")

validate_plymouth()
validate_grub()

if errors:
    print("Branding validation FAILED:")
    for error in errors:
        print(f"  - {error}")
    sys.exit(1)

print(f"Branding validation passed: {svg_count} SVG(s), {png_count} PNG(s), no external references.")
