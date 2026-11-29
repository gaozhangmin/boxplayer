# Windows installer artwork

Light ice-blue & white Windows installer bitmaps are generated from BoxPlayer's app icon (`../icons/icon.png`) via `../../scripts/generate-windows-installer-assets.py` (uncompressed 24-bit bottom-up BMPs):

- `hero-express-zh.bmp`, `hero-express-en.bmp` (1280 × 520): Express setup & progress hero banner fading to `#FFFFFF`.
- `hero-custom-zh.bmp`, `hero-custom-en.bmp` (1280 × 360): Custom setup & maintenance header fading to `#F2F7FF`.
- `hero-finish-zh.bmp`, `hero-finish-en.bmp` (1280 × 520): Completion hero banner with verified badge fading to `#FFFFFF`.
- `btn-express-{zh,en}.bmp`, `btn-install-{zh,en}.bmp`, `btn-launch-{zh,en}.bmp` (540 × 104): Rounded `#2979FF` CTA pills.
- `btn-folder.bmp` (72 × 60), `header.bmp` (150 × 57): Directory browse icon & MUI fallback header.
