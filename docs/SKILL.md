---
name: bobo-suite-hub
description: Use when continuing Bobo Engineering Suite, the blue-pink hub page that links all of Sanya's structural web apps (GitHub Pages repo sanyam1986s-hub/-1): add or edit an app card, fix the hub, change offline or auto-update behaviour, release a new hub version, test and back up.
---

# Bobo Engineering Suite (หน้ารวมโปรแกรม Bobo)

Live: https://sanyam1986s-hub.github.io/-1/  ·  Repo: sanyam1986s-hub/-1 (branch main; Pages serves branch gh-pages, push both)
Current version: 1.3.8 (18 Dec 2026)

## What it is
Static PWA on the same origin as every app (sanyam1986s-hub.github.io), so the hub can read each app's files to detect new versions, with no CORS problems.
- Click a card icon → opens the app. Tips (💡), offline save (⬇/✅), favourites (☆), recent row, search (/), dark mode, 🔔 update log.
- Auto version check: on load, every 30 min, when back online, on tab return after 15 min, and the ⟳ button.
- Offline: hub shell precached by sw.js. Apps with their own service worker (anchor-app) are warmed in a hidden iframe. Apps without one (BO2D/SA2D, ai-structure-3d-builder, plan2boq) are cached by the hub SW and opened offline at run/<folder>/ (network-first, so the offline copy refreshes itself whenever the app changes).
- Hub self-update: version.json + SW updatefound → toast "มีเวอร์ชันใหม่" → skip-waiting → reload.

## Files
| File | Role |
|---|---|
| apps.json | Catalogue: categories + apps (id, name, short, category, status live/drive/repo, url ../<folder>/, folder, icon, accent[2], standards, desc, tips[4], goodFor, offline.mode own-sw/proxy, version {type manifest/regex/meta/fingerprint, url, field/pattern}, knownVersion) |
| js/version-core.js | Pure functions (UMD, used by page, SW and tests): parseVersion, compareVersions, versionFromHtml, versionFromManifest, fingerprint (FNV-1a), diffState, thaiDate, assetsFromHtml (CDN allow-list) |
| js/hub.js | UI + detect/checkAll + saveOffline + launch + SW registration. HUB_VERSION const |
| sw.js | Shell cache bobo-hub-shell-v<ver>, apps cache bobo-hub-apps, CDN cache bobo-hub-cdn, run/ proxy (only folders with offline.mode proxy), message cache-app / skip-waiting |
| index.html, css/hub.css | Page and blue-pink theme (vars at top, dark via html[data-theme=dark]) |
| help.html | Full Thai manual with figures, worked site example, admin guide, changelog (#changelog) |
| manifest.webmanifest, version.json, CHANGELOG.md | Version + release notes |
| icons/ | logo.svg, mascot.svg, PNGs from tools/make_icons.py, icons/apps/<id>.svg (white line icons) |
| tools/bump.sh X.Y.Z | Bumps version in hub.js, sw.js, index/help (?v=, meta, title, hubVer), manifest, version.json |
| tools/build-single.py <repo> <hub-url> <out> | One-file backup build → versions/Bobo_Suite_vX.Y.Z.html |
| tests/run-tests.js [clonesDir] | Unit + catalogue + version consistency + SW files + DOM ids + icons; with clones dir (r_<folder>) also checks real apps |

## Add a new app
1. Add an entry to apps.json (copy an existing live one). Pick version.type: manifest (app has manifest "version"), regex (title like "App v1.2"), meta (`<meta name="app-version" content="1.2.0">`, best), or fingerprint (no version number; shows last-modified date).
2. offline.mode: own-sw only if the app's own folder really serves sw.js at its root; otherwise proxy.
3. Draw icons/apps/<id>.svg (64×64, white strokes, stroke-width 3).
4. Add the icon to SHELL_FILES in sw.js. Add a row to help.html section 8.
5. Bump, test, build single file, push main + gh-pages, check live.

## Design layer (v1.1.x) — js/fx.js, presentation only
- Sticky `.top` compacts after y>24 (`.top.scrolled`); `--hh` = header height, re-measured by ResizeObserver + transitionend (v1.1.2) so `.chipbar{position:sticky;top:var(--hh)}` always hugs it.
- `--p` scroll progress (CSS scroll-driven bar inside `@supports (animation-timeline: scroll(root))`), `#toTop` after y>600, scrollspy on chips, IntersectionObserver reveal with stagger, tilt only on `(hover:hover) and (pointer:fine)`, count-up on hero stats.
- hub.js fires `bobo:rendered` after every render → `BoboFx.afterRender()`. Respect `prefers-reduced-motion` everywhere.
- Trends used (sources: webflow.com/blog/web-design-trends-2026, netguru.com/blog/top-web-design-trends, InfoQ on scroll-driven animations being Baseline): scroll reveal, sticky glass header, bento panels, dot grid + aurora gradient, dark mode.

## Per-device usage / stars / comments (v1.1.0+)
- localStorage `bobo.hub.state`: `usage{id:{n,last,days{YYYY-MM-DD:n}}}` (60 days kept), `rating{id:1..5}`, `notes{id:[{t,text}]}` (MAX_NOTE 500 chars, always rendered with esc()).
- 📊 สถิติ exports `{kind:'usage-ratings-notes', usage, rating, notes}`; import merges. No network calls.
- Shared (all users) counts/ratings/comments need a backend (Cloudflare Worker + KV/D1, or Supabase/Firebase) → data becomes hosted, may cost money, needs moderation/spam limits. Sanya's choice; never set up without a yes.

## Checking versions against Google Drive (v1.1.3)
- Drive search: `mimeType = 'text/html'` ordered by modifiedTime desc lists every saved program build; also search titles for `_src.zip`, `SKILL_` per program.
- Live apps: the hub reads the version from the app itself; only `knownVersion` (test reference) needs bumping, and the local clone in /home/claude/src must be pulled first.
- Drive-only apps: set `knownVersion` and `driveLatest {file, date(+07:00)}` in apps.json; cards then show "ไฟล์ล่าสุดใน Drive <date>".
- StructDetailing's program version (AutoCAD plugin, `_src.zip`) runs ahead of its web preview page (v1.0.0) and web build zip (v1.15.1).

## Hosted apps inside the hub (v1.2.0) — apps/<id>/index.html
- For single-file programs whose newest build is only in Drive (no repo of their own): copy the file to apps/<id>/index.html, set url "apps/<id>/", status live, offline.mode "hub", version regex (title "… v1.6") or fingerprint, and knownVersion = what the file shows.
- sw.js HOSTED route + handleHosted: network-first with no timeout, so an online visit always gets the newest file; the cache is only for offline. cacheApp allows apps/<id>.
- Before publishing a file run the personal-data scan (scan.py with `python3 -I`: API keys, password/secret words, emails, phones, Thai ID 13 digits, Thai name prefixes นาย/นาง/น.ส., company/project words, every URL). Look at hits by hand ("จำกัด" is also the engineering word "limit"; "10.6.1.1" is an ACI clause). Base64 images: decode a sample and look.
- tests/run-tests.js "5c. hosted apps" repeats SECRET_RX/PERSON_RX, version match and the sw route; dom-test checks each card links to apps/<id>/.
- v1.2.0 published: RCDC v1.6, Steel ASD (AISC 360-22), Warehouse Preview v1.6.1, StructDetailing Preview v1.0.0, AISC Bolt Preview v1.5.0. Held back: Bobo Office (LINE bot code inside), แบบ น.๒/น.๔ (personal data).
- v1.3.0 (Round 7) published: RC Slender Column v1.3 (apps/rcslender, engine+ui+tests js, self-test 84/84) and StructDetailing Web v1.15.1 (apps/sdweb, Blazor WASM ~7 MB from Drive zip StructDetailing_web_v1.15.1, wwwroot only). Sanya's Round-7 ask ("ขึ้นทุกตัวที่ยังไม่อยู่บนเว็บ") was the yes.
- offline.files (v1.3.0): for an app that loads files after index.html (sdweb loads _framework/*.wasm from app.js), list them in apps.json offline.files (relative to the folder). sw.js hubExtraFiles() adds them to cacheApp; tests check every listed file exists. Never list paths with ".." or a scheme.
- Version source for sdweb is fingerprint (index.html carries the version only in a CSS comment); knownVersion = what the UI header shows (1.15.1), not app.js's "Web v1.15.0".
- Round 8 (v1.3.2): sdweb now built from StructDetailing source v1.23.1 (Drive zip). knownVersion 1.23.1; offline.files regenerated from the new _framework hashes (always rebuild that list after a new build, and git rm the old hashed files).
- How to build SD Web here: Sanya said yes (16 Dec) to install the .NET 10 SDK → `apt-get install dotnet-sdk-10.0` (Ubuntu archive; takes >10 min, run in background). Repo nuget.config clears sources → add `--source https://api.nuget.org/v3/index.json`. Publish: `dotnet publish src/StructDetailing.Web/StructDetailing.Web.csproj -c Release -o <out>` → copy `<out>/wwwroot/{index.html,app.js,_framework}` to apps/sdweb.
- Tests: build tests project WITHOUT `-o` (Program.cs finds samples via AppContext.BaseDirectory + ../../../../../), run `DOTNET_ROLL_FORWARD=Major dotnet tests/StructDetailing.Tests/bin/Release/net8.0/StructDetailing.Tests.dll` (net8 target on net10 runtime). v1.23.1 = 457/457.
- No headless browser here (playwright browser download is blocked) → web check = push, then open live apps/sdweb/ in the remote browser: header must read "v1.23.1 • อัปเดต …"; Workflow tab → ตัวอย่าง 3 ชั้น → 📚 ทำครบชุด gives เสา 24, คาน 162, พื้น 45, ฐานราก 24, โครงถัก 6, A 15 + S 14 sheets (Help example 5).
- v1.23 app.js calls api.anthropic.com only with a key the USER types in the Bobo AI panel (localStorage). Scanner flags "x-api-key"/"anthropic-version" as kw hits: expected, not an embedded key. Recheck `sk-ant` = 0 every build.
- Round 9 (v1.3.3, 17 Dec): "ขึ้นทุกโปรแกรม เอาตัว update สุด". Only RCDC had a newer Drive copy: RCDC_WebApp_v2.4.4.html in Drive 02 RCDC › Claude_RCDC_Design_v1.0 (folder 14ls7Z9MzskImjDqbji57YucwBrgsdKMt) → apps/rcdc/index.html. Scan: 0 keys; the 112 embedded webp manual images are TEST/sample models ("Unassigned"); check new ones as montages each time.
- RCDC version source is now regex `VERSION = '(\d+(?:\.\d+)+)'` on apps/rcdc/index.html (exactly one match; fingerprint no longer needed). Live check: header "v2.4.4 · 2026-12-17", sample loads already designed → Column & Wall 24 designed all pass, C1–C12 40×40 8-DB16 RB9@25 Pt 1.01 %, max flexure 0.332 (C8 3.5–7 m) = Help example 6.
- Anchor latest = anchor-app main `manifest.webmanifest` "version" (gh-pages has none). Read it with curl raw.githubusercontent.com; `gh api` to anchor-app / ai-structure-3d-builder / plan2boq / BO2D is refused (not attached). Round 9: 2.15.3 (= Drive = D:).
- v1.3.4 (17 Dec, Sanya: "เอาขึ้นทั้งหมด" + "รวมบอท ตัดหลังบ้านออก"): Bobo Office = LINE Bot v1.57.0 web edition at apps/office (no backend, AI off). Bobo Site v1.18.0 stays a Drive card: every Site command needs Claude AI (no local intent parser), so a no-backend build does nothing useful. LINE Bot has no own card: Office web IS its engine; LINE commands keep using the existing bot.
- v1.3.5 (17 Dec, Sanya: "ทำฟอร์ม Bobo Site"): Bobo Site Web v1.0.0→v1.0.1 at apps/site (new category "site" = คุมงานหน้างาน 🦺). No AI, no backend: esbuild bundles ONLY the pure functions of Bobo Site v1.18.0 src/tools/onsite.ts + pm.ts (evaluateChecklist, concreteAcceptance, formatDailyReport, formatNcr, weeklySummary, cpm, formatCpm, addDays, isoMinusDays) as IIFE `BoboSiteCore` (entry.ts → `esbuild entry.ts --bundle --format=iife --global-name=BoboSiteCore`), then ui.js (forms, localStorage key `bobo-site-web:v1`, copy/print/JSON backup) + index.tpl.html are inlined by build.py into one file. 7 tabs: daily, check, accept, ncr, cpm (+Gantt), week (+backup), help (4 real examples). Meta app-version "v1.0.1-web" (v1.0.1 fixed the header showing "vv1.0.0": strip the leading v before writing #ver); card regex same as Office. Test: `NODE_PATH=/home/user/testenv/node_modules node tests/site-test.js apps/site/index.html` (51 checks; numbers = Help example 8: fc′240 tests 255/248/236/229 → 237.7 < 240 fail; CPM A3 B5 C4 D2 E6 → 18 days, D TF 2, A→B→C→E). Build kit (entry.ts, ui.js, index.tpl.html, build.py) is in Drive 11_Bobo Site. Bump the web version (meta + #ver label) for every fix.
- How the bot web edition is built (scripts kept in Drive 00, NOT in this public repo because they list server setting names): unzip bobo-line-bot_vX_src.zip → copy src → add src/webindex.ts (UI routes only: /f/ /d/ /app/(say|calcs|selftest|form|reset) /r/ /a/*.png /) and src/standalone/webmain.ts (main.ts importing ../webindex, bar "🌐 Bobo Office (เว็บ)") → trim in the copy: tools/defs/system.ts keeps only webapp_lookup + news_today; handler.ts drops /anchor /app /skills /approvals /testapproval, approval decisions, /claude SOS and the help lines about them; jobs/run.ts autoFix → "", github undefined, no rescue button; jobs/deps.ts approvalDeps → undefined; agent.ts prompt drops the Bobo Claude lines; devapp simSay prefixes "Bobo " to "/version" too → `node webbuild.mjs <src> out.html "Bobo Office"` (esbuild iife; stubs dev/*, ops/maintenance, store/drive, web/anchorapi, skills/*; renames server setting names to CFGn; worker URLs → https://bobo.offline; meta app-version vX-web) → grep the output: 0 workers.dev / LINE_CHANNEL / ANTHROPIC_API_KEY / GITHUB / learn_skill / dispatch_claude / Bobo Claude / BC- / /webhook → node test (20 checks: /version, beam+column calc, backend commands gone, calcs list, /d/ form, /r/ report, removed routes 404) → jsdom load 0 errors → copy to apps/office/index.html. Card version regex: app-version" content="v(\d+(?:\.\d+)+)-web".
- Known quirk (plugin's own UI, not hub): right after "ตัวอย่าง 3 ชั้น" the steps checklist still shows "ยังไม่มีโมเดลสถาปัตย์" until ทำครบชุด runs.
- Scan every .html/.js/.mjs under apps/<id>/ (tests do this now). For .wasm, scan `strings` output; long hex hashes false-match the Thai-ID pattern.

## Google Drive layout (Round 6) — one folder per program
Parent: Bobo Engineering Suite (1VF3YxpzdxIiNJWh2Am4pfAETzZAg5Wjm). Subfolders:
00_หน้ารวม Bobo Suite (hub backups: html, src zip, SKILL md) · 01_Anchor Support Design · 02_RCDC · 03_StructDetailing ·
04_Warehouse Preview · 05_AISC Bolt Preview · 06_AI Structure 3D Builder · 07_Plan2BOQ (3D-QTO-BOQ) · 08_RC Slender Column ·
09_Bobo Office · 10_Bobo LINE Bot · 11_Bobo Site.
- From now on, upload each hub backup into 00_หน้ารวม Bobo Suite (1ons02H14d9FKXkTXasnFirazQmr4JNa8), not the parent.
- The Drive connector can only move items it created (canMoveItemWithinDrive). User-made folders/files stay where they are; list them.
- Before a move check sharing: destination must not be shared wider than the source; never change sharing.
- Left in place on purpose: น.๒/น.๔ permit (personal data), books (Silo, ฐานรากเสาเข็ม, ฐานรากเยื้องศูนย์), Claude Code Playbook, old non-movable items.

## Release workflow (every fix)
1. Targeted edits only. Never edit other app repos from here (anchor-app belongs to its own task; link only).
2. `bash tools/bump.sh X.Y.Z`, then add notes to CHANGELOG.md, version.json changes, help.html #changelog.
3. Also bump `manifest.webmanifest` "version" (a test checks it). `git clone` apps read-only into /home/claude/src/r_<folder>; run `node tests/run-tests.js /home/claude/src` → must be 0 FAIL (WARN lines are info).
4. `python3 tools/build-single.py . https://sanyam1986s-hub.github.io/-1/ versions/Bobo_Suite_vX.Y.Z.html`
5. Commit, `git push origin main && git push origin main:gh-pages`. Pages API is blocked by the proxy; pushing gh-pages is what deploys. curl to github.io is blocked too: check the live page with the browser or WebFetch.
5b. DOM tests: `node tests/dom-test.js /home/user/testenv/node_modules` (jsdom@24; `npm i jsdom@24` in /home/user/testenv if missing) → 0 FAIL.
6. Live test (also scroll to the bottom and look at header + chip bar): title/version, versions detected, "เตรียมใช้ออฟไลน์ทั้งหมด" reaches 4/4, run/<folder>/ opens, update toast appears for returning visitors.
7. Back up: Google Drive folder "Bobo Engineering Suite" (single-file HTML + SKILL.md), this SKILL.md in /mnt/project-files/skills/bobo-suite-hub/. D:\Claude_Project only when a computer is connected.

## Lessons
- `.ibtn .badge{display:flex}` beats the hidden attribute → keep `[hidden]{display:none!important}` at the top of hub.css.
- BO2D root index registers sw.js but only SA2D_WebApp/ has one → SA2D must be proxy mode.
- Drive-only apps (now only แบบ น.๒/น.๔) show as "ยังไม่ขึ้นเว็บ" cards. Putting one online is a public post: ask Sanya first.
- countUp: a rAF timestamp can be earlier than t0 → clamp k with Math.max(0, …) and add a setTimeout fallback, else a stat flashes "-1/4".
- Header compacts with a CSS transition; measuring on a fixed timeout caught it mid-transition and left a strip under the header → measure on ResizeObserver/transitionend.
- After launch(), re-render (setTimeout renderAll 250 ms) so the card's open count updates.
- Round 3 branch hosted-apps was merged as v1.2.0 (git apply -3; resolve sw.js version + keep both test sections). Sanya picked "5 first".
- When an app moves from Drive card to live, DOM tests that look for a drive card must point to an app that is still drive-only (now permit).
- Live check of hosted apps: open apps/<id>/ in the browser and run the built-in sample (RCDC: Create Project → Design All → 24 columns all pass).
- Round 6: Drive tidy. Moves are folder-level where possible (a folder move carries its children); ancestors search pages only ~5 items, so report folder moves as "whole folder".
- Byte-compare a Drive file with a live app via raw.githubusercontent.com/<owner>/<repo>/main/index.html (curl to github.io is blocked). Round 7: AI3D v5.9 and Plan2BOQ were identical, so not re-published.
- dom-test needs `NODE_PATH=/home/user/testenv/node_modules node tests/dom-test.js` if passing the path argument doesn't find jsdom.
- After a push, Pages takes ~1 min; a 404 on a new apps/<id>/ right after push is just the rebuild.
- help.html changelog headings must be plain `<h3>vX.Y.Z — date</h3>` with no id (a test matches it).
- The anchor-app thread saves new Anchor builds to the Drive root; they will need moving into 01 again (or that thread should upload to 01_Anchor Support Design 1OQcQN-WGdPeo6h7KXlU21MSM-4-KM3HN).
- v1.3.7 (18 Dec): standing rule from the user (17 Dec, RCDC thread): "ทำเสร็จทุกครัง update ขึ้น เวบทุกครั้งและทุกโปรแกรมถ้ามีแก้ไข" — every program that changes must reach the hub the same round. RCDC v2.5.0 taken from Drive folder 14ls7Z9MzskImjDqbji57YucwBrgsdKMt (RCDC_WebApp_v2.5.0.html, sha256 c378effe…0ca2) → apps/rcdc/index.html unchanged; card desc + knownVersion 2.5.0; Help example 9 first copied the RCDC manual's Footing Editor example (1.40×1.40×0.30, qa 10). v1.3.8 wrongly replaced it with values from an OLD autosaved project (FC1 100×100×30, qa 20) that RCDC re-opened from the shared test browser's localStorage. v1.3.9 restored the manual's numbers after reproducing them on a clean sample: FC1 140×140×30, qa 10, 8-DB12@20 (q 8.61/10 = 0.861, Mu 1.78/φMn 6.34 = 0.281, one-way 0.456, punch 0.201); DB16 auto @30 = 6-DB16 φMn 8.36; DB16@20 = 8-DB16 φMn 10.99, 0.162; @50 → FAIL s,max 45. RCDC manual ch.15 is correct. Scan: 0 keys/emails/phones; image check = compare data-URI md5 sets vs the old copy (0 new images this round).
- v1.3.9 lesson: before any live check of RCDC (or any app that autosaves), start from a CLEAN project. RCDC re-opens localStorage 'boboRCDC.last' on boot; open Start page → Configure, untick "Re-open last project on startup", reload, then New → "Use the built-in sample model" → Create Project. Re-tick the box afterwards (the browser is shared). Settings carry over if you only open a new sample while an old project is loaded.
- v1.3.9: hub apps/rcdc/index.html sha256 c378effe…0ca2 = Drive RCDC v2.5.0 (no redeploy needed). Help example 6 step 2 now says how to open the built-in sample.
- v1.4.0 (18 Dec): RCDC v2.5.1 from Drive folder 14ls7Z9MzskImjDqbji57YucwBrgsdKMt (RCDC_WebApp_v2.5.1.html, sha256 00df2c99…3d3b; VERSION = '2.5.1', BUILD_DATE 2026-12-18) → apps/rcdc/index.html; knownVersion 2.5.1; Help ex.6 header v2.5.1. Scan clean, 0 new images. Hub version jumped 1.3.9 → 1.4.0 (avoid 1.3.10 so string compares stay safe).
- v1.4.1 (18 Dec): RCDC v2.6.0 from the same Drive folder (RCDC_WebApp_v2.6.0.html, sha256 58879d9e…f058; VERSION = '2.6.0', BUILD_DATE 2026-12-18; adds Layout plans + Help ch.16) → apps/rcdc/index.html; knownVersion 2.6.0; Help ex.6 header v2.6.0, ex.9 now says "v2.5.1 ขึ้นไป". Scan clean, 0 new images. RCDC v2.7.0 is in progress in the RCDC thread, so expect another sync (next hub version 1.4.2).
- v1.4.2 (18 Dec): RCDC v2.7.0 from the same Drive folder (RCDC_WebApp_v2.7.0.html, sha256 95feabfb…a5b8; VERSION = '2.7.0', BUILD_DATE 2026-12-18; paper/scale auto-pack, Bar Cut List, steel section edit/group, ETABS brace I/J + Geometry Check, SHS/RHS fix; Help ch.17) → apps/rcdc/index.html; knownVersion 2.7.0; Help ex.6 header v2.7.0. Scan clean, 0 new images. Drive upload by file reference only works for files under /home/user (copy there first).
- v1.4.3 (18 Dec): RCDC v2.7.1 from the same Drive folder (RCDC_WebApp_v2.7.1.html, sha256 98f8e350…96cc; VERSION = '2.7.1'; spread footing drawings in F1/F2 format, sub-base material settings in Footing Editor) → apps/rcdc/index.html; knownVersion 2.7.1; Help ex.6 header v2.7.1. Scan clean, 0 new images. Pages can lag ~30 s: if the live header is still old, wait and reload with a new ?t= query.
- v1.4.4 (18 Dec): RCDC v2.7.2 from the same Drive folder (RCDC_WebApp_v2.7.2.html, sha256 40b4859a…7b45; VERSION = '2.7.2'; beams on column/slab layouts, combined Framing Plan with DXF, beam line groups, column/slab mark groups; Help ch.18) → apps/rcdc/index.html; knownVersion 2.7.2; Help ex.6 header v2.7.2. Scan clean, 0 new images.
- v1.4.5 (18 Dec): RCDC v2.7.3 from the same Drive folder (RCDC_WebApp_v2.7.3.html, sha256 dd456152…1264, 7,050,345 B; VERSION = '2.7.3'; full pile cap set F1–F12 + schedule, click/window/lasso selection + auto grouping, B1-1 (25x50) names, Truss Joints, steel drawing set, Bar Cut List/model DXF; Help ch.19) → apps/rcdc/index.html; knownVersion 2.7.3; Help ex.6 header v2.7.3. Scan clean, 0 new images. The RCDC repo (rcdc-design-center) is not readable from raw here (404), so Drive is the source for the sha check.
- v1.4.6 (18 Dec): RCDC synced to v2.7.4 from Drive RCDC_WebApp_v2.7.4.html (7,100,023 B, sha256 8db96a41…8f8e; box/window/crossing selection in every Layout, no Shift). Scan clean, 112/112 images, 0 new. Tests 404/35/51 PASS.
- v1.4.7 (18 Dec): RCDC synced to v2.8.0 from Drive RCDC_WebApp_v2.8.0.html (7,181,232 B, sha256 16d67af2…90c5; Roof menu purlins/sag rods/turnbuckles, colour schemes, slab panel edit, 2-layer slab bars, 3D in calc report). Scan clean, 112/112 images, 0 new. Tests 404/35/51 PASS.
- v1.4.8 (18 Dec): RCDC synced to v2.8.1 from Drive RCDC_WebApp_v2.8.1.html (7,245,414 B, sha256 188f99d1…e13d; elevations, wall girts, wind posts, gutter/downpipe sizing, install details, A1 S-R01..S-R05). Scan clean, 112/112 images, 0 new. Tests 404/35/51 PASS.
- v1.4.9 (18 Dec): RCDC synced to v2.8.2 from Drive RCDC_WebApp_v2.8.2.html (7,290,262 B, sha256 9a31bc1c…54f2; truss sheets with member letters, D# joints, Section A-A, member schedule; SFX/SFR support schedule, plate + anchor to AISC ASD 89). Scan clean, 112/112 images, 0 new. Tests 404/35/51 PASS.
