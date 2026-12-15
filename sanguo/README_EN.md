# Three Kingdoms · Divided Realms

<p align="center">
  <img src="../assets/images/sanguo.svg" alt="Three Kingdoms · Divided Realms" width="200">
</p>

A zero-dependency browser pixel strategy game built around a **real-time, free-development** grand map — raise troops, manage internal affairs, and compete with Wei, Shu and Wu for the realm. No turns, no "end turn": time flows continuously and the player and AI act at the same time.

[中文说明/Chinese Documentation](README.md)

> This build already includes the **main menu, real-time grand map, internal affairs, deployment, fortification, xun events, and hegemony milestones, plus saves & victory** (Wave 0–2, Wave 4, Wave 5): pick Wei/Shu/Wu at the start (the other two go to AI), and the map, clock, tax/develop/build/recruit, attacking cities & passes, three-tier city fortification, the every-10-day random-event prompt, milestone rewards, autosave and the end-of-game verdict screen are all playable; officers, diplomacy and technology arrive in later versions. See the full [operations guide](spec/OPERATIONS.md).

## 🎮 About the Game

On an 18×12-tile continent, three factions — Wei (blue), Shu (deep green) and Wu (crimson) — contend over **18 cities and 4 neutral passes**, laid out after the historical geography of the late Han: Wei holds 9 cities across the Yellow River basin and the Central Plains, Shu keeps 4 inside the Yizhou basin behind the Qinling ridges and the Three Gorges, Wu takes 5 along the middle and lower Yangtze. Time advances in continuous game-days, resources accrue from cities, and AI factions independently recruit and launch attacks — captured cities instantly change owner and are recolored. The player can pause, change speed, and inspect any city at any time.

Every visual is drawn from 16×16 pixel sprites: terrain variants, tiered city gates, passes, faction banners, officers, resource and action icons — all from one unified 16-color palette and atlas, with no image files and no third-party runtime dependencies.

## ✨ Features

- 🗺 **Real-time free development**: no turn system; time starts flowing at 1× the moment you press "Start", one game-day = 30 s, with 1×/2×/4× speed and pause (time freezes but orders remain possible)
- 🏯 **Pixel grand map**: 18×12 tiles, 18 cities + 4 passes; directional road network (horizontal/vertical/diagonal) links cities, rivers auto-bridge, terrain includes plains/farms/mountains/snow peaks/forests/bamboo/rivers (the Yellow River and Yangtze cross the realm, northern ranges guard Wei's back, Longshan–Qinling wall off the west, Wushan gates the Three Gorges)
- 🚪 **Passes are real chokepoints**: map roads and marchable corridors share one source, an unheld pass blocks the way and cannot serve as a relay. Three frontier passes each hold one border corridor — Yangping (Wei↔Shu: 2 days once held, flatly unreachable otherwise), Ruxukou (Wei↔Wu: 3 days vs 20 around it), Xiling (Shu↔Wu: 3 days vs unreachable) — while Hulao is Wei's interior shortcut across the Central Plains (3 days via the pass vs 4 around it). Targets you cannot reach stay listed, greyed out, with the reason spelled out
- 🎨 **Territory coloring**: each city's 3-tile domain renders as a contiguous tint whose opacity fades with distance; instant recolor on capture
- 🕹 **Pixel title screen**: the first screen fits without scrolling; the backdrop is composed live from the map's own 16×16 sprites (ridges, moon, citadels, faction flags, officers and troops) dimmed by a binary-dither overlay instead of a blur
- 🚩 **Pick your faction**: click a Wei/Shu/Wu card on the title screen, then hit "Start" — the one you choose is the human player, the other two hand over to AI (no hardcoded player faction)
- ⚔️ **Autonomous AI**: non-player factions recruit and attack on their own timers, and they contest the passes too — expansion targets include adjacent passes, so AI-held corridors shift over time; march routes and outcomes are visible in real time
- 🛡 **Fortification**: three defense postures on your own cities — Alert / Hold / Last stand trade committed troops plus gold for +10%/+20%/+30% defender strength for 10 game-days. Re-issue as often as you like (troops are topped up or refunded to the new tier, gold is repaid for it), and the posture lapses on expiry or when the city is breached; passes get no bonus
- 📜 **Xun events**: one xun every 10 days, with a 55% chance of one of 6 events (refugees, passing caravan, plague, Yellow Turban remnants, a famous scholar, harvest disaster). A non-blocking overlay at the top offers two choices; effects only shift that city's gold/food output factor and morale. Leave it untouched for 3 days, or hit "Skip all", and the default option is applied for you
- 🏆 **Hegemony milestones**: 4 chains — seize Hulao pass, recruit your first notable general, survive one assault (repel it while fortified), control five cities. Each completion is logged with a Toast and a small reward, and the HUD tracks "Hegemony n/4" live
- 🖱 **Map interaction**: drag to pan, wheel, **two-finger pinch on phones** (anchored at the finger midpoint so the map follows your fingers) or +/− to zoom; "Fit" stretches the map to the **full screen width** (both side frames sit flush on the screen edge, no empty margin) while you **drag vertically** to reach the north and south ends, and any frame stays flush with the screen edge however far you zoom in and pan out; click a city for an info card (troops/gold/food/buildings/neighbors/domain)
- 📖 **Same-source legend**: faction flags and terrain thumbnails in the help panel are taken directly from the game's real sprites, not redrawn swatches
- 🎛 **Collapsible HUD**: the top-left shows only "Day X" by default; expanded, speed and city count sit on the same row, with gold/food/troops and hegemony-milestone progress below
- 💾 **Autosave & victory conditions**: the game writes to `localStorage` every 30 game-days, on every city/pass capture and at the end of the run — reload and hit "Continue" to resume the same faction; unify all 18 cities to win, lose every city to fall, and day 365 decides by city count, with a result screen that offers "Play again"
- 📱 **All-device support**: PC keyboard/mouse + touch panning; auto landscape guidance and lock on phones (Android fullscreen + orientation lock, iOS guidance), with "Continue" in portrait
- 🧩 **Site integration**: the in-game top-right "←" returns to the Three Kingdoms title screen (clock paused + instant save, resumable via "Continue"); the way back to the site's game center is the "Game Center" entry on that title screen; comment/share hooks stay wired, and the site's comment/share floating buttons are hidden throughout so they never cover the map controls

## 🎯 Current Gameplay

1. **Pick a faction**: click a Wei/Shu/Wu card on the title screen and press "Start" — the run immediately flows at 1× (with a save present you can "Continue" instead, which resumes paused; or delete the save)
2. **Read the map**: pan around, click a city to see its owner, troops, gold/food and buildings
3. **Control the pace**: use pause / 1× / 2× / 4× at bottom-right to watch AI growth and sieges; 30 s = 1 game-day
4. **Check info**: expand the top-left HUD for faction totals; open Help for faction/terrain legends and the event log
5. **Internal affairs & deployment**: click one of your cities for tax/develop/build/recruit; click "Deploy" to pick a target and troop count — garrison, attack cities, capture passes — armies always take the **shortest road route**, with march days derived from map road tiles rather than city-hop count. **Unheld passes block the way**, and unreachable targets are listed greyed out with the reason (which pass to capture first, or whose city sits on the road). Officers/diplomacy/technology come later; see [spec/OPERATIONS.md](spec/OPERATIONS.md)
6. **Fortify a city**: click one of your cities → "Fortify" → pick Alert / Hold / Last stand, trading troops and gold for a 10-day defender-strength bonus. The info card then shows a `Fortified +N% · until day X` chip, which drops automatically on expiry or when the city is breached
7. **Handle xun events**: on the first day of each xun a random event pops a non-blocking overlay with two options (the default one is marked). It only changes that city's output factor and morale; ignore it and the default is auto-applied on day 3, or hit "Skip all"
8. **Race for the realm**: hold all 18 cities to unify, lose them all to be eliminated; if nobody decides by day 365 the city count settles it, and the result screen lets you restart with another faction

## 🔧 Technical Implementation

- **State / view separation**: `game-state.js` (single source of truth + pub/sub), `clock.js` (frame loop and fixed-order daily settlement), `systems/*` (`economy`/`military`/`victory`/`events`/`milestones` as pure functions), `storage.js` (the `GameSave` layer), `view-map.js` (rendering), `view-ui.js` (HUD, action panel, main menu, result screen, event overlay), `prototype.js` (interaction compatibility layer); legacy display data is smoothly migrated into `GameState`
- **One config source for base data**: terrain, cities, passes, factions, generals, milestones, economy, military (incl. the three fortification tiers), decree points, clock, AI, output and action-bar settings live in 16 sections of `js/game-config.js`; UI copy and the help panel are derived from the same place, so tuning a number means editing one file
- **Fixed settlement order**: day +1 → output (with xun-event factors) → fortification expiry → decree points → xun event roll → AI → march → victory check (with autosave) → milestone scan → `clock:tick` broadcast; the whole chain freezes together with pause
- **Pixel assets**: `pixel-art.js` with 46 static sprites + `pixel-anim.js` with 12 frames across 4 animations; atlas 160×96 / 58 frames; spec in `spec/PIXEL-SPEC.md`
- **Zero-build single file**: `tools/build-index.js` inlines CSS and 16 JS modules into a self-contained `index.html` you can double-click to run
- **Zero runtime dependencies**: native Canvas 2D plus `localStorage`, with an isolated global namespace; only site-wide features (theme/comments/share) load on demand from `../assets/js/`
- **Roadmap**: `spec/DEVELOPMENT-PLAN.md` (Waves 0–6 with acceptance checklists)

## 🌐 Browser Compatibility

All modern browsers (Chrome / Firefox / Safari / Edge). Landscape orientation is recommended on mobile.
