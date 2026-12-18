# TRINE: THE CHRISTMAS HEIST

A browser-based 3D stealth and objective game set in a stylized interpretation of Trine University's Angola campus.

**Current build:** `0.35.0` — forensic campus fixes from the five-area
audit (map layers, buildings, landscape, roads/parking, sports):
barrel-roof fins removed, Thunder Dome hollow with collided ends,
stadium terraces, Quest Hall footprint, road-aware entrances,
aisle-derived parking with reserved accessible stalls, yellow masked
centreline, Maumee signs/crossings, official layer memberships in
`cats[]`, 19 FAC facility POIs. Full evidence and honest limits in
`FORENSIC-CAMPUS-ANALYSIS-v0.35.0.md`. Party/menu/mobile/music/
multiplayer/scooters unchanged from v0.34.0.

## v0.35.0 — Forensic campus fixes
- Barrels open-ended with segment end caps clamped to footprints
  (fins hung 55-116 m below eaves); flat-roof units inside footprints.
- Thunder Dome hollow base band + interior turf, colliders all sides,
  fixed lettering; stadium stepped terraces (bench rows were inside
  the stand box), press box on legs with glass + lettering, floodlight
  lamp grids, scoreboard face with score/clock blocks.
- Quest Hall inferred 26x17 m footprint (labelled inference) +
  entrance; Bock/SDI entrances off their party wall; road-aware
  entrance scoring with pins (MTI/James/ARC/Hershey/Ice), 34 primary
  + 3 secondary entrances, 0 approaches inside another building.
- Height records corrected (Ford 11, Reiners 8.5, Taylor 9.5,
  Ingledue 5.5); window storey rows decoupled from the 11 m cliff;
  MTI true gable ridge; fixed wall signage replaces billboards
  (MTI/ARC/Hershey/Ice/Dome/entry/directional/T-tower).
- Parking stalls flank real service aisles: 2,609 stalls, 1,251 fleet
  + 10 hero cars, 0 car centres on service aisles (was 555). Lot 19
  17 stalls, Lot 7 22, Lot 23+25 390, Lot 11 39. 94 accessible stalls
  (4 van) reserved empty, hatched access aisles, ISA glyphs + signs.
  35 lot ground signs (19 official + 16 unnamed PARKING).
- Yellow centreline masked at junctions/zebras (682 dashes); 47 street
  signs with Maumee repeats on the campus frontage; 7 marked Maumee
  crossings (28 zebras total); STOP/speed/pedestrian sign legends;
  sidewalks on the campus-core hierarchy, University Avenue outer only.
- Hedges dense-sampled incl. end blobs, shrink-to-fit, per-blob
  terrain, collider chain ~1.6 m; ornamental pines clear the footway
  (>1.45 m); both festive tree pairs placed; ponds level ice with
  shoreline; grass patches above land tints with rotated rim checks.
- Data: official layers preserved in `cats[]` (63 memberships,
  Campus Tour 14, Engineering 4), 19 FAC facilities as child POIs
  (labels + minimap dots), James label disambiguated.
- Furth steps/urns off Maumee, doors on the wall, inscription;
  Jannen mound 18.44 m + warning track/backstop mesh/foul poles;
  Weaver 16.5 m penalty box, 11 m spot, goal nets; tennis net/tape,
  regulation doubles lines, fence posts/gates/colliders; water-tower
  collider + taper braces; banners 66 on 222 lamps (docs corrected).
- Verify: `npm run validate:campus`, `npm test` (63), `npm run build`,
  `npm run sim:headless`, `npm run audit:map`. Numeric evidence only;
  visual verdict still needs a playtest screenshot.

## v0.34.0 — Placement, public party, NPC crowd, performance
- Party placement audit is numeric: 164 items checked, 0 floating,
  0 intersections, 0 dance-floor obstructions, 0 blocked paths;
  behind-bar/DJ/wall cavities unreachable, perimeter 328/328 blocked.
- Campus placement audit in `sim:headless`: all 1,348 cars inside
  parking polygons, trees/lamps/signs clear of buildings and roads,
  0 car overlaps.
- Speakers are proper cabinets on stands (woofer, tweeter, grille),
  angled at the dance floor; the huge black panels are gone.
- Interior is sealed below the rotated exterior shell (same x/z):
  wood floor, closed ceiling, night windows, no grass/outside leak,
  no squeezing behind walls/stage/bar. Soles ground on floor/tiles.
- Party feels full: 17 NPCs including DJ GLENN — 4 at the bar with
  drinks, a tasteful kissing couple with hearts, a pole dancer,
  5 dancers, table and standing groups; animated, colliders, paths clear.
- Blondie removed completely; roster is 8 again and a stale Blondie
  selection falls back to Heister.
- HUD: nothing covers anything; radio/stamina have a clear gap,
  emote bar is aligned on the right, chat feed shows recent messages
  and your own bubble is depth-test-free so it always appears.
- **Join Public Party** button: no code, first player hosts, max 12
  players; private 5-letter rooms unchanged. Peer-to-peer: the
  public party lives while its host is online.
- Smooth: adaptive pixel ratio from frame-time EMA, campus hidden
  while in the sealed party, no sun shadow pass indoors, party NPC
  animation at 30 Hz, labels/minimap throttled/skipped in party,
  and 729 static party meshes merged into 18 draw calls.

## v0.33.1 — Party floor, screen, skin, walls, HUD
- Floor slab top is exactly floorY and dance tiles sit 1 cm proud;
  player/remote/DJ soles ground on those surfaces (was sinking 8-18 cm).
- Big east-wall screen flashes TIP THE DJ / DEPOT PARTY (capped
  brightness, no blinding flash).
- Blondie and Demon Girl: fair/white skin via skin-pixel detection in
  the character shader (outfit colours untouched) + fair pack skin.
- Walls: full-perimeter collision audit (328/328 outside points
  blocked), movement substeps + hard room clamp, booth/stage/bar-end
  colliders so nobody slips behind the booth or onto the stage.
- Party HUD hides minimap, objective, timer, Kisko and detection;
  chat, emotes, radio, stamina and EXIT stay. Centred bars reserve
  space so nothing ever covers the music pill or stamina bar
  (desktop + mobile; stamina visible on phones again).

## v0.33.0 — Depot Grill Party verification + detail upgrade
- Walls: procedural brick texture, wood wainscot, chair rail/baseboards/
  crown trim, 6 framed posters + menu board, window mullions/sills.
- Bar: varied bottles with necks/caps/labels (48), taps, glasses with
  coloured drinks/straws/coasters on bar and every table, brass foot
  rail, front panels, shaker, ice bucket, fruit bowl, tip jar.
- Furniture: stools with backs/foot rings, chairs with legs/cushions,
  plates, pendant lights over bar/tables, stage platform + cables,
  balloon clusters, dance-floor confetti, potted plants, dartboard.
- DJ GLENN is now a real character (Calm Dude Mixamo model) with
  clothes recoloured black/gold, cap, gold headphones, sunglasses,
  gold chain; dance-layered mixing, scratch forearm, hand-up.
- Numeric audit in code (party.audit): detail counts, colliders,
  spawn clearance. Interior fitted in footprint, not surveyed.

## v0.32.0 — Emotes + DJ GLENN

- **8 emotes in every mode:** Dance, Jump, Wave, Spin, Dab, Clap,
  Bow, Heart. Keys **1-8** or tap the glass emote bar (icons only on
  phones). Each plays ~1-3 s with a label bubble over your head,
  then returns to auto-dance/idle; moving cancels. Mixamo humans get
  bone-layered poses, pack characters (Storm/Skeleton) whole-body
  bounce/spin/tilt/bow.
- **Multiplayer:** emote id + sequence sync in the state stream, so
  room friends see your emote and bubble; ids are sanitised.
- **Blondie (9th character):** blonde party girl — fair skin, long
  blonde hair, pink top/bow, sunglasses on her head. Built from the
  existing embedded Elizabeth model retextured (no new Mixamo
  download); a real blonde Mixamo model needs the user's Adobe
  sign-in and can replace her later. Menu card/preview, all modes,
  dance and emotes work.
- **DJ GLENN:** animated DJ behind the upgraded booth — headphones,
  sunglasses, cap, gold chain, scratching arm, head bob, periodic
  hand-up — with a neon **DJ GLENN** sign, mixer/laptop, neon booth
  strips and three capped-opacity light beams over the dance floor.

## v0.31.0 — Depot Grill Party

- 8th mode card: **Depot Grill Party**. Spawns inside an interior bar
  built inside the real Depot Grill footprint (269.7, -295.6): bar
  counter with bottle shelves and stools, tables/chairs, checkered
  dance floor, DJ booth with spinning decks, speakers, disco ball,
  coloured party lights (capped, no blinding bloom), string lights,
  neon DEPOT GRILL sign, windows to campus, EXIT door back to menu.
  Furniture/wall collision; camera clamped inside the room.
- **Auto-dance:** stand still in the party and your character dances
  (bounce, arm waves, sway — Mixamo humans and pack characters);
  moving stops it, stopping resumes. Remote friends dance too.
- **Chat:** type in the chat bar (Enter/Send, phone-friendly), text
  appears in a speech bubble over your head for ~4.5 s. In a room,
  chat relays through the host so friends see each other's bubbles.
  80-char cap, HTML stripped, canvas-rendered (no injection).
- **Party playlist:** special party set from the embedded 30s preview
  tracks (Sexyy Red, Cotton Eye Joe, Dua Lipa, Rihanna, Bossman Dlow,
  Rema, Beastie Boys, Future) — previews only, no full songs. Radio
  pill controls work in the party.
- No timer/guards in party mode; other modes unchanged.

## v0.30.0 — real-campus verification

- Pitched roofs actually pitch: subdivided roof caps (hip roofs were
  flat, MTI gable warped/floating); Forman low-pitch; dormers oriented
  to each building's long axis, Fabiani 4 south dormers, none invented
  on Forman/Sponsel/Furth.
- Glass facades have glass: Best/James/Bock/SDI curtain wall with
  blue-grey panes, white mullions, brick piers, grey band.
- Ponds all blue; tennis blue surround/turquoise courts; bunkers
  #E8D9B0; James teal roof #2F6B5E, pergola attached, forecourt tables,
  trees out of Thunder Drive; bridge truss + T discs mounted on mast.
- Thunder Dome enclosed (navy base, closed ends, colliders); ARC/Ice
  Arena shallow barrels springing at eaves; sports halls sparse high
  windows; entrances for residences/athletics; Ketner signage and
  Hershey wing zoning; arena fascia + brick base; ARC TRINE sign.
- Two water towers separated (ANGOLA near Furth, T tower SE of quad);
  Furth white statue, 12 steps, cheek walls/urns, 3 dark doors.
- Roads darker winter asphalt, no centre dashes on divided University
  Avenue, sidewalks on major streets, lamp dedupe <18 m, parking
  light poles clear of stalls, boundary hedge gaps at roads/rail.
- Weaver regulation markings (9.15 m circle, 40.32 m box), softball
  flat pitching circle, lower baseball mound, fountain ice jet,
  blue directional signs, University Avenue median trees.

## v0.29.0 — main menu redesign

- Desktop: two glass panels — LEFT character selection with a live 3D
  stage (real in-game model, idle animation, slow turntable, drag to
  spin with inertia, accent ring/name/tagline per character, prev/next
  arrows) over a 4x2 character card grid; RIGHT mode cards with icons,
  one-line summaries and Play pills, room host/join card, controls hint.
- Apple UI throughout: SF font stack, Liquid Glass blur+saturate,
  squircle radii, specular edges, soft shadows, springy hover/selection
  transitions, animated aurora backdrop + menu snowfall, gold/navy.
- Portrait phones: stacked — stage, horizontal snap-scrolling character
  row, mode cards (summaries kept), room card; safe-area insets, radio
  pill clear of content. Reduced-motion/transparency respected.
- Preview pauses while in-game/hidden tab; WebGL failure falls back to a
  stylised initial-letter stage. All 8 characters / 7 modes / room codes
  / menu radio unchanged.

## v0.28.0 — mobile experience

- Portrait phones: objective + timer top bar only (brand hidden),
  104px minimap (tap to expand), Kisko collapsed to count/status,
  small detection pill, stamina hidden, mini radio bottom-left,
  compact joystick/button cluster with safe-area insets, small EXIT.
- Touch: action buttons fire on pointerdown (were click = release,
  swallowed during multi-touch); each button tracks its own pointer,
  so joystick + RUN + JUMP + camera drag work simultaneously;
  crouch shows toggled state; sprint releases on cancel/blur.
- "EXIT TRAINING" renamed EXIT; objective guidance is a live arrow
  in the objective card (relative to camera) + "follow the arrow"
  copy; minimap goal label matches the mode (TREE/DELIVER/WINDOW/...).
- Tests: `src/game/__tests__/input.test.js` simulates multi-touch.

## v0.27.0 — map verification

- Stadium reframed on its real NW-SE axis: end zones at the NW/SE ends,
  stands NE/SW, corner floodlights, scoreboard beyond the SE end.
- Soccer markings only on Weaver Field; Jannen + softball diamonds with
  home plate NW, grass infields, dirt cutouts, dugouts and backstops.
- Quad allée no longer crosses Forman Hall; fountain frozen (ice, no jet).
- Tennis: real 2+4 court groups, full line sets, no pitch underlay.
- Campus road is Thunder Drive (Park Avenue east of College Street);
  37 street signs, 21 zebra crosswalks, 19 ground lot-number signs,
  real parking polygons + lot numbers on the minimap.
- Buildings: ARC/Hershey and Best/Pellegrino footprints split, Bock and
  Steel Dynamics footprints added (no dead roof overrides), labels
  terrain+ridge height, entrances on the right buildings.
- Colours: grass #719C5D, roads vs parking asphalt split, gold stall
  lines, turquoise tennis, pale bunkers, frozen ponds, navy end zones,
  sage roofs render sage, emissives toned, hero cars desaturated.
- Landmarks: Thunder Dome shell, ARC barrel on its own roof, brick
  entrance sign at University Avenue, Furth statue, water-tower
  lettering, railway crossbucks, Reiners flag, bridge T discs/landings,
  lamp banners on University Avenue (71 total). Trees off fairways/greens.
- Verify: `npm run validate:campus`, `npm test`, `npm run audit:map`,
  `npm run sim:headless`.

## v0.26.1 — parking visuals

- Stall lines: thin faded paint from the exact stall transform (side +
  head lines), cars centred with zero heading jitter. Audit: 2,940
  stalls, car-to-stall max offset 0.004 m, angle diff 0.
- Wheel stops: one per stall at the stall head (were at the aisle),
  1.7 x 0.15 x 0.15 m, grounded; 0 misplaced in audit.
- Curbs: road curbs no longer placed on service aisles or inside lots;
  lot perimeter curbs only in runs clearing every road surface.
- Asphalt texture toned down (blotches/cracks/patches much fainter);
  fleet scaled to fit stalls and desaturated toward realistic colours.

## v0.26.0 — windows + parking intelligence

- Windows: facade textures no longer draw windows; the instanced overlay
  (frames/lintels/sills/mullions, 3.4 m bays, 3.6 m floors) is the single
  window system, so no window sits on top of another window.
- Parking: each lot's orientation comes from its polygon principal axis;
  double-loaded rows (5.0 m stalls + 6.0 m driving aisle), stalls
  perpendicular to the aisle, cars nose-to-aisle consistently per row,
  stall lines drawn from the same grid cars park in. Audit: 100% of cars
  inside parking polygons, 0 overlaps. Too-small lots left empty.
**Target:** up to 12 players, desktop + mobile, seven game modes.

> This is a fictional game world, not a campus-navigation tool. The geometry is a simplified, non-surveyed game layout. Players should not use the game to trespass, enter restricted buildings, or approach real people.

## v0.25.0 — e-scooters + camera floor clamp

- 14 e-scooters scattered at deterministic-random clear spots just off
  paths/roads (never on pavements, in buildings/props, or on gameplay
  points), teal dots on the minimap (grey = dead). Walk into one to ride:
  11 m/s top speed (sprint is 7.0), smooth accel/turn, lean into turns,
  analog throttle on the joystick. Battery is 60 seconds of riding per
  scooter and persists where you leave it — no recharge, dead stays dead.
  E / INTERACT button / Space hops off; the scooter stays where left.
  Battery pill shows only while riding. Guards still detect you, faster
  (x1.35 rate, noise at speed). Works in all 7 modes; multiplayer avatar
  sync carries a riding flag.
- Camera can no longer pass through the floor: camera y is clamped to at
  least terrain height + 0.6 m every frame.

## v0.24.0 — web visual ceiling

- Lighting: winter-afternoon sun (34°, longer shadows, shade ~49% of
  sunlit for contact feel), gradient sky dome with exact fog/horizon
  match, outdoor-sky IBL (environmentIntensity 0.34), texel-snapped
  shadow follow (no edge swimming), pixel budget 3.7 Mpx, no bloom /
  no blinding light. SSAO deliberately not added (composer would cost
  MSAA + double draw calls).
- Materials: 1024² procedural PBR-ish canvas textures (brick at true
  scale, asphalt, concrete slabs, green grass, shingle roofs) with
  bump + roughness maps, anisotropy 16; parking tiling bug fixed.
- Geometry: +16,607 instanced detail instances (55,904 total, +2 draw
  calls): lintels/reveals/jambs/pilasters, benches, bike racks,
  hydrants, bus shelters, planters, bollards, 130 new trees, car
  mirrors/roof snow/plates; hero-car stall overlaps 6 → 0. Grounding
  max offset 0.078 m, placement violations 0.
- Characters: colour audit never blank, per-part fallback colours,
  pack animation rebuilt (knee/elbow signs, real squat, pose blends),
  props hand-tracked, Storm tail, Demon wings flap, guard cone apex at
  torch lens, students distinct from guards and each other.
- Effects: two-layer snowfall (6.5× near-camera density), footprints
  in snow, breath puffs, glow motes capped 0.26, pooled window
  shatter wired into Window Panic. Compact transparent HUD, embedded
  music, multiplayer rooms, 7 modes preserved.

## v0.23.0 — maximum-detail quality upgrade

- Rendering: MSAA actually on (composer removed), pixel-ratio budget,
  tighter sharper shadows, matched sky/fog, subtle IBL, anisotropy 16,
  static-matrix freeze. No bloom, no blinding light.
- Campus: +30,177 instanced detail elements (cornices, window frames,
  curbs, crosswalks, wheel stops, shrubs, string lights, landmark and
  field markings) in only +18 draw calls; grounding max offset 0.078 m.
- Characters: foot-slide roughly halved, idle breathing/head look,
  accessory detail; guards rebuilt (cone/flashlight were inverted),
  NPC students distinct from guards.
- Cars: per-car tint variety, real-car proportions.
- UI: Liquid Glass polish, retina minimap, bigger touch controls,
  radio pill; snowfall around player, tree/shrine glow, menu snow.

## v0.22.2

- Controls: no stuck keys after Alt-Tab, no repeat-triggered actions, joystick finger no longer moves the camera.
- Multiplayer: no ghost avatars after a player leaves; old sessions closed before host/join.
- A capture can no longer add time; decoy sits on the terrain.

## v0.22.0 — full audit + fix (see ../AUDIT-CHECKLIST-v0.22.0.md)

- **Music radio in-game.** 28-track hip-hop→country playlist (Sexyy Red,
  Drake, Future, Morgan Wallen, Cotton Eye Joe, Dua Lipa, Rihanna,
  BossMan Dlow, Rema, Beastie Boys) as official 30-second iTunes previews;
  starts on first click/tap, prev/play/next/mute pill in menu and game.
  Full songs are copyrighted and are not bundled.
- **Nothing floats.** Root cause: terrain draping only applied to geometry
  larger than 50 m. Roads/paths/parking/land now drape per-vertex
  (max offset 0.08 m, was up to 4.43 m); 181 buildings get foundation
  skirts (0 floating, was 121, max gap 5.26 m); cars/trees/lamps/signs/
  landmarks grounded and placement-validated.
- **Green grass.** Base ground and all non-road/parking/path land are
  winter greens (#67854f ground, #5d7d4a golf, #4e6e42 forest...); roads
  asphalt, parking grey + gold lines, paths cream.
- **Character colours.** Diffuse textures extracted directly from GLB
  bytes (bypassing the loader path that could silently yield white),
  never-white outfit fallback, saturation boost; all 8 audited.
- **Modes winnable + guards pathfind.** Hide & Seek/Traitor points moved
  out of buildings, Team Tag spawn fixed, Window Panic panes snapped to
  facades (0.35 m) in the academic core, 180 s limit, occlusion; A*
  wired into guard/NPC movement (Furth guard 0 m→295 m per 120 s patrol).

## v0.21.0 — colours, Window Panic, multiplayer rooms

- **Character colours fixed.** All six embedded Mixamo GLBs were audited:
  every material carries a real diffuse texture and the diffuse images are
  non-white (e.g. Heister body average RGB 61,51,51). The white look came
  from the FBX conversion's KHR_materials_specular [2,2,2] extension plus
  bloom washing the diffuse out. Human materials are now rebuilt as plain
  MeshStandardMaterial with the diffuse map in sRGB, envMapIntensity 0.35,
  and bloom is removed. Visual confirmation still needs a playtest screenshot.
- **Window Panic (7th mode).** 40 coloured glass windows on building
  facades around campus, crosshair HUD, click/tap or F to shoot (raycast
  from camera centre), shatter shards, score counter, 120-second limit,
  destroy 30 to win.
- **Multiplayer rooms.** Host or join by 5-letter room code from the menu.
  WebRTC via the free PeerJS broker — no custom server. Position, rotation
  and character choice sync; the host relays guest updates. Honest limits:
  needs internet, the PeerJS broker must be reachable, strict NATs can
  block connections, and objectives/guards/NPCs are not synced (each player
  runs their own mode state). Solo vs AI works fully offline as before.
- Mode audit: tree pickup/delivery no longer triggers in non-heist modes,
  the hidden tree label no longer resurrects outside heist/artifact, and
  every mode has a start toast, objective, progression and win path
  (verified headlessly, 200 frames per mode/character).

## What works in the current prototype

- Real-geometry campus (v0.4.0, accuracy pass v0.4.1): 181 actual building footprints and 287 real road, service-drive, footway and rail segments from Overture Maps / OpenStreetMap, with all 60 official Trine Angola locations (names, categories, positions from Trine's campus-map data at map.trine.edu) labelled in-world. The playable area is the real campus bounding box, about 1,248 x 1,039 m, at true scale, 1 game unit = 1 m (v0.5.0; 0.4.x compressed this). Building collision uses the footprint polygons, not boxes. No satellite imagery is bundled; the ground is stylized snow with real roads, paths, parking polygons, pitches, golf fairways/greens/bunkers, water and forest drawn on it. Facade colours, roofs and landmarks (white cable-stayed pedestrian bridge and pergola at the James University Center, Furth Center columned portico, Zollner Stadium navy end zones and floodlights, Ice Arena/ARC barrel roofs, quad fountain, water tower) were modelled from Street View reference notes (May/Sep 2023 imagery observed as notes only; no Google imagery copied). Street View has no coverage on west Thunder Drive or the south athletics roads, so Fabiani/Hershey/MTI/ARC facades remain simple masses.
- Player model is approximately 1.95 m tall. Building heights are plausible estimates (not surveyed) kept at human scale against the player; interiors are not modelled.
- Third-person character and follow camera.
- Keyboard movement, sprint, crouch, jump, and two-axis mouse-drag camera control (drag up to look up toward building facades, or down to raise the view over campus).
- Mobile virtual joystick and touch actions.
- Randomized Christmas tree spawn.
- Tree pickup and delivery to the James University Center delivery zone.
- Hidden Kisko shrines and six randomly assigned powers.
- Two-slot local power inventory, Q to activate, R to switch.
- 10-second radar cycle with a 3-second reveal window.
- Mini-map, objective HUD, stamina meter, and mission-complete state.
- GitHub Pages deployment workflow.

## Run locally

Requirements: Node.js 22 or later and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`).

Run the campus-data validation, gameplay rules tests and production build. The campus validator checks all 60 official locations, footprint/road counts, player scale and that spawn, tree and delivery points sit outside building footprints:

```bash
npm run validate:campus
npm test
npm run build
npm run preview
```

## Controls

| Action | Desktop | Mobile |
|---|---|---|
| Move | W A S D / arrows | Virtual joystick |
| Sprint | Shift | Hold RUN |
| Crouch | C | CROUCH |
| Jump | Space | JUMP |
| Interact / pick up | E | INTERACT |
| Activate Kisko | Q | KISKO |
| Switch Kisko slot | R | SWITCH |
| Camera | Drag mouse on the world | Drag on the world |

The game uses a third-person orbit camera. Drag horizontally to rotate around the player; drag upward to look up toward buildings, or downward to raise the camera for a more map-like view. Mobile camera rotation is performed by dragging on the 3D view, outside the control buttons.

## GitHub Pages

1. Create a new GitHub repository named `trine-christmas-heist`.
2. Upload or push the complete contents of this folder to the repository's `main` branch.
3. In repository Settings → Pages, choose **GitHub Actions** as the build and deployment source.
4. Push to `main` or run the workflow manually under Actions.
5. When the workflow succeeds, GitHub Pages will show the public game URL. For a project repository, it will normally be `https://YOUR-USERNAME.github.io/trine-christmas-heist/`.

The included workflow installs dependencies, runs tests, builds the game, and deploys `dist/` to Pages. GitHub Pages serves the browser client; it does not host the real-time multiplayer server.

## Project structure

```text
src/
  game/
    config.js       # Campus landmarks, objective locations, mode and Kisko definitions
    world.js        # Stylized 3D campus blockout
    player.js       # Third-person player model
    input.js        # Keyboard, mouse and touch controls
    Game.js         # Local game loop and Christmas Heist prototype
    rules.js        # Shared, unit-tested gameplay rules
    __tests__/
  ui/
    app.js          # Menu, HUD, minimap UI, lobby-coming-soon notice
  main.js           # Application entry point
docs/
  GDD.md            # Game design document
  ARCHITECTURE.md   # Technical architecture
  ROADMAP.md        # Development plan and acceptance criteria
.github/workflows/
  deploy.yml        # GitHub Pages deployment
```

## What is not online yet

The current prototype is local single-player. The UI deliberately labels party creation and the five additional modes as Phase 2 / planned. Real multiplayer requires an authenticated room service and an authoritative match server. Do not publish Supabase secrets or server credentials in this repository.

## Campus map reference

Since v0.4.0 the geometry is real map data, not hand-digitized estimates: building footprints and road/path centre-lines come from Overture Maps (OpenStreetMap / Microsoft ML Buildings, release 2026-12-16.0, ODbL), and place names, categories and positions come from Trine University's own campus-map data. Coordinates are in `src/game/campus-data.js` (1 game unit = 1 m horizontally, origin 41.6313N 85.0097W, X east, Z south). Building heights are plausible estimates, trees sit on green areas from aerial imagery rather than surveyed positions, and interiors are not modelled. This is still a stylized game world, not a navigation tool.

- Trine University, [2022 Campus Map PDF](https://www.trine.edu/campus-life/images/2022-campus-map.pdf).
- Trine University, [Interactive Campus Map](https://map.trine.edu/).
- Trine University, [Campus page](https://www.trine.edu/about/campus/index.aspx).
- Trine University, [Athletic and Recreational Facilities](https://payments.trine.edu/student-affairs/campus-life/athletic-facilities/index.aspx).
- Trine University, [Virtual Tour](https://trine.edu/admission-aid/visit/virtual.aspx).

See `docs/CAMPUS_RECONSTRUCTION.md`, `docs/campus-locations.csv` and `docs/campus-roads.csv` for the current reconstruction inventory and segmented street layout.
- Three.js, [Documentation](https://threejs.org/docs/).
- Supabase, [Realtime documentation](https://supabase.com/docs/guides/realtime).
- Cloudflare, [Durable Objects WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/).

## License and ownership

No third-party campus imagery or 3D building assets are bundled. Before choosing a public code license or using official marks, confirm the desired licensing and branding permissions.
