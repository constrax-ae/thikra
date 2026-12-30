# Logo tools (2026-12-30)

The logo files in `web/src/brand/` are made from the ORIGINAL thin logo in `brand/logo-originals/` by `brand/bolden-logo.py` (bolder outline,
counters kept open). To change the weight, change the level and run it again; do not edit the SVGs by hand.

    python3 brand/bolden-logo.py brand/logo-originals/logo-en.svg brand/logo-originals/logo-ar.svg web/src/brand 1

The opening animation's pieces (`core/brand-intro-data.ts`) come from the same originals:

    python3 brand/splash-animation.py brand/logo-originals/logo-en.svg brand/logo-originals/logo-ar.svg /tmp/preview.html core/brand-intro-data.ts

The app icons (web `app-icons/` and `mobile/assets/`) are drawn by `brand/app-icon/build.py` (see its header).
