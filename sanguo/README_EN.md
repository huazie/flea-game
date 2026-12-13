# Three Kingdoms · Divided Realms

<p align="center">
  <img src="../assets/images/sanguo.svg" alt="Three Kingdoms · Divided Realms" width="200">
</p>

A zero-dependency browser pixel strategy game built around a **real-time, free-development** grand map — raise troops, manage internal affairs, and compete with Wei, Shu and Wu for the realm. No turns, no "end turn": time flows continuously and the player and AI act at the same time.

[中文说明/Chinese Documentation](README.md)

> This build already includes the **real-time grand map, internal affairs and deployment** (Wave 0–2): the map, factions, clock, AI, tax/develop/build/recruit, and attacking cities & passes are all playable; officers, diplomacy, technology and seasonal events arrive in later versions. See the full [operations guide](spec/OPERATIONS.md).

## 🎮 About the Game

On an 18×12-tile continent, three factions — Wei (blue), Shu (deep green) and Wu (crimson) — contend over 16 cities and 2 neutral passes. Time advances in continuous game-days, resources accrue from cities, and AI factions independently recruit and launch attacks — captured cities instantly change owner and are recolored. The player can pause, change speed, and inspect any city at any time.

Every visual is drawn from 16×16 pixel sprites: terrain variants, tiered city gates, passes, faction banners, officers, resource and action icons — all from one unified 16-color palette and atlas, with no image files and no third-party runtime dependencies.

## ✨ Features

- 🗺 **Real-time free development**: no turn system; one game-day ≈ 60 s, with 1×/2×/4× speed and pause (time freezes but orders remain possible)
- 🏯 **Pixel grand map**: 18×12 tiles, 16 cities + 2 passes; directional road network (horizontal/vertical/diagonal) links cities, rivers auto-bridge, terrain includes plains/farms/mountains/snow peaks/forests/bamboo/rivers
- 🎨 **Territory coloring**: each city's 3-tile domain renders as a contiguous tint whose opacity fades with distance; instant recolor on capture
- ⚔️ **Autonomous AI**: Shu and Wu recruit and attack on their own timers; march routes and outcomes are visible in real time
- 🖱 **Map interaction**: drag to pan, wheel or +/− to zoom, "Fit" to return to the full view; click a city for an info card (troops/gold/food/buildings/neighbors/domain)
- 📖 **Same-source legend**: faction flags and terrain thumbnails in the help panel are taken directly from the game's real sprites, not redrawn swatches
- 🎛 **Collapsible HUD**: the top-left shows only "Day X" by default; expanded, speed and city count sit on the same row, with gold/food/troops below
- 📱 **All-device support**: PC keyboard/mouse + touch panning; auto landscape guidance and lock on phones (Android fullscreen + orientation lock, iOS guidance), with "Continue" in portrait
- 🧩 **Site integration**: back to the game center plus comment/share entry points; the theme follows the site's saved preference (no in-game toggle); floating buttons are hidden in-game to avoid covering map controls

## 🎯 Current Gameplay

1. **Read the map**: pan around, click a city to see its owner, troops, gold/food and buildings
2. **Control the pace**: use pause / 1× / 2× / 4× at bottom-right to watch AI growth and sieges; 1 minute = 1 game-day
3. **Check info**: expand the top-left HUD for faction totals; open Help for faction/terrain legends and the event log
4. **Internal affairs & deployment**: click one of your cities for tax/develop/build/recruit; click "Deploy" to pick a target and troop count — garrison, attack cities, capture passes. Officers/diplomacy/technology come later; see [spec/OPERATIONS.md](spec/OPERATIONS.md)

## 🔧 Technical Implementation

- **State / view separation**: `game-state.js` (single source of truth + pub/sub), `clock.js` (frame loop and fixed-order daily settlement), `view-map.js` (rendering), `prototype.js` (interaction compatibility layer); legacy display data is smoothly migrated into `GameState`
- **Fixed settlement order**: day +1 → economy → decree points → events → AI → march → victory check → event broadcast
- **Pixel assets**: `pixel-art.js` with 46 static sprites + `pixel-anim.js` with 12 frames across 4 animations; atlas 160×96 / 58 frames; spec in `spec/PIXEL-SPEC.md`
- **Zero-build single file**: `tools/build-index.js` inlines CSS and 7 JS modules into a self-contained `index.html` you can double-click to run
- **Zero runtime dependencies**: native Canvas 2D with isolated global namespace; only site-wide features (theme/comments/share) load on demand from `../assets/js/`
- **Roadmap**: `spec/DEVELOPMENT-PLAN.md` (Waves 0–6 with acceptance checklists)

## 🌐 Browser Compatibility

All modern browsers (Chrome / Firefox / Safari / Edge). Landscape orientation is recommended on mobile.
