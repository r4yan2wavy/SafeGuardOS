# SafeguardOS brand assets

A calm, trustworthy identity for a family computer: deep navy, a calm blue
shield and a single path mark. Nothing childish, nothing copied from another OS.

## Palette

| Token | Hex | Use |
|---|---|---|
| Navy 950 | `#061426` | boot background, dark surfaces |
| Navy 900 | `#0A1F38` | panels, dark theme base |
| Navy 800 | `#102C4D` | raised dark surfaces |
| Blue 600 | `#2563EB` | primary actions, links, shield |
| Blue 500 | `#3B82F6` | accents, progress |
| Blue 300 | `#93C5FD` | highlights on dark, secondary text |
| Blue 100 | `#E8F0FE` | light tint surfaces |
| Success | `#0F8A63` | allowed states |
| Danger | `#C02626` | blocked/destructive states |
| Ink | `#0F172A` | primary text on light |
| Muted | `#64748B` | secondary text |

Wallpapers and the login background use navy gradients with very low-opacity
rings, a faint shield watermark and a subtle grid. Accent glows stay below 35%
opacity so text remains readable.

## Typography

**Inter** (with DejaVu Sans / system-ui fallback) for all interface text.
Weights: 400 body, 600 labels/actions, 700 headings, 750 wordmark. The wordmark
is set tight (`letter-spacing: -3px` at 104 px). Code uses a monospace stack.
Fonts are never embedded or downloaded; the image ships Inter.

## Shape and spacing

- Radii: 8 px controls, 12 px cards, 18 px dialogs, pill badges.
- Spacing scale: 4, 8, 12, 16, 20, 24, 32, 40, 48 px.
- Borders are 1 px, low-contrast; shadows are soft and restrained.
- Focus rings: 3 px blue at 35% opacity, never removed.
- Minimum interactive size: 40×40 px.

## Asset inventory

```
branding/
├── logo/                 primary mark, mono mark, wordmark, lockups, favicon
├── icons/                48px rounded-square app icons
├── wallpapers/           light/dark 1920×1080 SVG wallpapers
├── lightdm/greeter.svg   login background
├── install/              mirror of installed filesystem paths
│   └── usr/share/
│       ├── backgrounds/safeguard/{safeguard-light.svg,safeguard-dark.svg,greeter.png}
│       ├── icons/hicolor/scalable/apps/safeguard-*.svg
│       ├── branding/safeguard/*.svg + logo-light.png (slick-greeter logo)
│       ├── plymouth/themes/safeguard/  two-step theme + generated PNGs
│       └── grub/themes/safeguard/      theme.txt + background.png
└── tools/
    ├── make-pngs.py      deterministic stdlib PNG generator
    └── validate.py       SVG/PNG/asset validation
```

The greeter uses `greeter.png` as its background and the generated transparent
`logo-light.png` shield as the greeter logo (`slick-greeter.conf`).

Plymouth uses the **two-step** module (no script interpreter dependency). It
reads `background-tile.png`, `header-image.png`, `box.png`, `watermark.png`,
`lock.png` and `corner-image.png` from the theme directory, with colours from
`safeguard.plymouth`. The GRUB theme uses `background.png` and leaves font
selection to GRUB's default font, so the image does not depend on a generated
`.pf2` font.

Installing these files does not by itself activate the themes: the image build
must set the Plymouth theme to `safeguard` (the build hook does) and point GRUB
at `/usr/share/grub/themes/safeguard/theme.txt` (the current build integration
does **not** yet set `GRUB_THEME`, so verify this before claiming a branded GRUB
menu). Both themes must be visually validated in QEMU; they have not been
boot-tested in the authoring environment.

## Usage

- Use the reverse lockup on navy/dark backgrounds, the primary lockup on white.
- Keep clear space of at least half the shield width around the mark.
- Do not recolour, stretch, rotate, add outlines/shadows, or place the mark on a
  busy photograph.
- App icons use the same navy/blue gradient with white line glyphs; keep the
  12 px corner radius at 48 px.
- The SafeguardOS name and visual identity are reserved; see `LICENSE`. A
  modified distribution must not present itself as an official release.

## Regenerating and checking

```bash
python3 branding/tools/make-pngs.py
python3 branding/tools/validate.py
```

The PNG generator uses only the Python standard library (`zlib`, `struct`,
`math`) and is deterministic for a given Python version. SVGs are the masters;
edit an SVG, then re-copy it into `branding/install/usr/share/...` and regenerate
the PNGs if the wallpaper/greeter changed.

## Honesty

These are design assets, not evidence of a working boot experience. The
Plymouth/GRUB themes, greeter rendering and desktop appearance require a booted
VM to validate; the cloud authoring environment has no root, QEMU or ISO and has
not produced screenshots.
