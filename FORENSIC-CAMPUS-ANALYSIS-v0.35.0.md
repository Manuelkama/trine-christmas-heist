# TRINE: The Christmas Heist — Forensic Campus Analysis v0.35.0

Date: 2026-12-18. Baseline: v0.34.0. Sources: the five forensic area
reports (`forensic-area1-map-layers.md` … `forensic-area5-sports-landmarks.md`
in `~/workspace/trine-heist/`), each a numeric audit of the game code and
data against Trine's official campus-map data (map.trine.edu data files),
Overture/OSM geometry, and regulation dimensions where applicable.

**Honesty statement up front.** This pass did **not** re-inspect the live
interactive map visually, and no screenshot or playtest verdict exists for
v0.35.0. Every claim below is numeric: code geometry, placement registries,
and headless audits (`npm run audit:map`, validator, tests, headless sim).
The user's playtest screenshot remains the visual verdict, exactly as in
previous versions. Reference imagery was never copied into the game.
Accuracy and completeness were prioritised over speed, per instruction;
where a fact could not be verified from data, it is listed under
"Cannot / unconfirmed" rather than invented.

Scale: 1 game unit = 1 metre, origin 41.6313N 85.0097W, X east, Z south.
Heights are plausible estimates, not surveyed. Road widths are class
lookups, not measurements. The world is a stylized game campus for friends,
not a navigation tool and not commercialized.

---

## Area 1 — Map layers and locations

Official data: 60 Campus Map selectable locations in Angola (34 building,
7 field/athletics, 19 parking), 61 buildings in the full dataset (Brooks
College of Health Professions is Fort Wayne/Regional only and correctly
excluded), 19 nested FAC facilities with no geometry, 40 locations in at
least one of 8 layers, 63 layer memberships total. The other 20 Campus
locations are in no layer: 19 parking lots + Quest Hall.

Defects found: Campus Tour (14) and Engineering (4) layers absent from game
data; multi-layer membership flattened to one primary category (63 → 40);
Student Residences count coincidentally right (11) with wrong membership
(Reiners is the source member, Fabiani is Campus Tour only); Quest Hall
categorized without source basis; "Parking" is a game-invented category;
19 FAC facilities missing; James label collided with University Center
Apartments; duplicate Lot 20 records (ids 51/52) are official and distinct.

Fixes in v0.35.0:

- `cats[]` on every location record preserves exact official layer
  membership: Academic 9, Administrative 7, Athletics 12, Campus Tour 14,
  Engineering 4, Guest Housing 2, Student Life and Dining 4, Student
  Residences 11; 63 memberships over 40 locations. Primary `cat` kept for
  palettes/UI, with inferences documented in code (Fabiani primary Student
  Residences is description-based; Quest primary "Health and Services" is
  inferred from its Campus Health Center description; Parking is invented).
- 19 FAC facilities are child POIs (`CAMPUS_FACILITIES`): Club Z, Fabiani
  Theatre, Ketner Sports Center, MILL, Mark and Sarah Music / Ruoff
  Mortgage Esports Arena, Metal Technologies Health and Fitness Center,
  Podcast Studio, Ryan Concert Hall, Ryan Pro Shop, Ryan Skywalk, Shive
  Field, Storm's A-Brewing, The Bean Counter, The LINK, Trine Bowling
  Alley, Trine Broadcasting Network, Trine University Bookstore, Wells
  Theater, Whitney Commons Café. Small labels (max 2, within 45 m, never
  crowding building labels) + minimap dots/tiny labels within 110 m.
  Offsets around the host point are deterministic markers meaning "inside
  this building", not surveyed positions.
- James label is now "JAMES UNIVERSITY CENTER".
- Wording corrected to "60 Campus Map locations in Angola".
- Campus Tour order is recorded in the area report for a future tour mode;
  no route was invented.

## Area 2 — Buildings

Inventory: 187 footprints rendered (was 186; Quest added), 34/34 building
locations now have a same-named footprint and a generated entrance. All
roof/height overrides still apply to exactly one footprint each (audit:
dead overrides 0/0).

Key defects and fixes:

- **Quest Hall** had no footprint/mesh/entrance; its official point
  (-211.9, -394) sits in the Lot 26 parking polygon beside a service
  drive. v0.35.0 adds a **sensible inferred** 26×17 m, 5.5 m footprint
  (x -213…-187, z -400.5…-383.5), labelled as inference in code, shifted
  east/north to clear the service-drive ribbon and the unnamed house
  southeast. South entrance. Stall generation keeps cars out of it
  (Lot 26: 30 stalls). This is not surveyed geometry.
- **Bock/SDI entrances** were co-located on their shared party wall at
  (263, -140), facing into each other. Entrance placement is now
  road-aware: every edge ≥7.5 m is scored (distance to official point,
  approach road/path proximity — footway at the door good, carriageway
  bad, no road within ~25 m bad — parking-asphalt approach, facade
  length), with a hard reject when the approach point is inside another
  building, plus hand pins. Bock (259.1, -132) and SDI (274.1, -132) now
  form a south entrance row. Audit: 34 primary + 3 secondary entrances,
  0 approaches inside another building.
- Pinned/road-aware entrances: MTI east (-376.7, 93.7, was west across
  golf), James south pergola side (103.7, -68.8, was north notch), ARC
  east (-95.6, 148.1, was north notch), Hershey east (-183.7, 52.5),
  Ice Arena east (198.7, -352.5), Quest south (-200, -383.5). Best Hall
  moved south to the footway; Reiners courtyard entrance retained;
  Depot Grill entrance is on its north edge (party interior untouched).
- **Height records** corrected to effective mesh heights: Ford 8.5→11,
  Reiners 11→8.5, Taylor 7.7→9.5, Ingledue 8.5→5.5, Thunder Dome extent
  110×76→64×52. A test asserts record = effective height.
- **Flat-roof units** floated outside footprints (Best Hall, unnamed
  block): units now require all four corners inside the polygon, and are
  suppressed under the ARC/Ice barrels. Pitched vents sit at the actual
  roof surface (Forman's 2.6 m low-pitch ridge no longer has vents
  floating 1.7 m above it).
- **Window rows** decoupled from the 11/12 m cliff: storey tiers
  (1 row <6.8 m, 2 rows ≥6.8 m, 3 rows ≥10.5 m), so Ford reads 3 levels
  and 11 m halls differ from 8.5 m blocks. Trine Family Training Center
  added to the sports-hall sparse-window set.
- **MTI gable** is now a true gable: ridge along the long axis, vertical
  gable ends (previously hip-form despite the "gable" override).
- Secondary entrances for large extra blocks (≥500 m², >30 m from the
  primary door, max 2/place, duplicate-edge guard): 3 placed.
- Still inferred/unconfirmed: Hershey/ARC split, Best/Pellegrino split,
  Bock rectangle (8.2×16 m), SDI, Trine Family rectangle, satellite-block
  identities, Pellegrino brick vs glass, Best Hall point 5.4 m outside
  its footprint. These are documented, not presented as surveyed.

## Area 3 — Landscape

Inventory: 448 placed trees in the registry (318 surveyed kept of 420,
130 planted, ornamental pines, festive/decorative), ~1,983 shrub blobs,
hedges, 950 grass patches, 5 ponds (18,011 m²). Centre-point placement
was already strong; defects were edge/footprint effects.

Fixes:

- **Hedges**: clearance sampled every ≤0.8 m including the end-blob
  overhang (coarse length/8 sampling let end blobs sit inside buildings
  at (347.5, -182.2) and on parking at (223.5, -128.5)); shrink-to-fit
  instead of dropping; per-blob terrain height; collider chain every
  ~1.6 m (was 5 colliders over ~26 m, walk-through). 65 hedges placed.
- **Ornamental quad pines**: east row hung 0.4–0.5 m over the footway at
  head height. Trunks now require >1.45 m road-edge clearance, shifting
  outward to fit. Audit: 6 pines, min clearance 1.62 m. (Two candidate
  spots no longer qualify rather than overhanging the walk.)
- **Festive tree pairs**: James east and fountain west members never
  placed (clearance failures). Fallback candidate lists place both
  pairs. Audit: festiveTrees 4, missing 0.
- **Ponds**: level frozen-ice surfaces at each pond's lowest rim height
  (rim ranges 0.18–2.46 m; previously draped over the slope), colour
  from `LAND_STYLE.water` (the constant was dead), darker shoreline
  ring, ice/snow patches.
- **Grass patches**: raised to +0.032 (above forest +0.014 / golf +0.012
  tints that buried ~612 of 950), 8 rotated-ellipse rim samples checked
  against buildings/excluded land/road surfaces. 950 placed.
- Mulch rings shrink off excluded land; `clearSpot`/foundation shrubs/
  hedges exclude fairway/green/tee/bunker/golf; entrance planters
  require >0.9 m road clearance (was >-0.4); boundary hedge segments
  keep off fairway/tee/parking/pitch.
- Not fixed/invented: surveyed-tree canopy overhang (high, visual only),
  tree species (no species data; silhouettes by hash), golf completeness
  (12 fairways/7 greens/15 tees/18 bunkers, clipped at boundary, no cart
  paths — missing holes not invented), forest/golf polygons are land
  tints, not literal boundaries.

## Area 4 — Roads, sidewalks, parking

Skeleton is real: 287 ways, 24.88 km, 32 named streets, 34 parking
polygons (8.82 ha). Road widths remain class lookups (residential 9 m,
service 6 m, footway 2.6 m, Maumee 15 m) — not measurements.

Parking (the largest defect): stalls ignored drive aisles — 1,188/2,940
stall centres (40.4%) and 555/1,348 fleet cars sat on service-road
ribbons. Stall orientation was vertex-PCA (Lot 19 axis 81° wrong with
3 stalls; Lot 11 and Lot 23+25 42° wrong; Lot 7 only 11 stalls).

Fix: stalls **flank the real service-drive aisles**, nose toward the
aisle, every centre + corner validated inside the polygon, off public
roads/footways/buildings and off service ribbons. Polygons with no/few
aisles get a supplementary grid with searched axis/phase (longest edge /
PCA / edge directions / cardinal), capped by area. Layout is cached;
fleet/hero/accessible all sample the same validated set.

Evidence (audit `parkingPolys`): **2,609 stalls** total; 1,251 fleet +
10 hero cars; **0 car centres on a service aisle**. Per-lot: Lot 14 285,
Lot 21 418, Lot 13 115, Lot 23+25 390, Lot 1 156, Lot 11 39 (was
PCA-broken), Lot 20 east 74 / west 67, Lot 17 61, Lot 12 88, Lot 19 17
(was 3; strict street/aisle exclusion caps it — geometry limit, not
forced onto Elliot Drive), Lot 4 103, Lot 6 16, Lot 16 35, Lot 26 30
(Quest footprint respected), Lot 7 22 (was 11), Lot 10 26, Lot 8 67,
unnamed polygons 5–131 each (previously one had 0). Shared stall side
lines are deduped (no coincident-quad z-fighting). Car detail anchors
rescaled to the applied fleet scale; car colliders fit the 5.0 m stall.

Accessible parking: allocated **per polygon** (ADA-style counts, capped
8/polygon), nearest building points, spread along the lot, every 6th
van-accessible. **94 accessible stalls (4 van), 91 with a neighbouring
reserved access-aisle stall** (rest painted strip), hatched aisles, ISA
glyphs on ground and signs, **0 occupied** by fleet/hero, **94/94
signed** (sign position guaranteed with stall-head fallback). Lot 14
has 7, Lot 7 has 1, Best/Forman served via Lot 1 (6). Previously: 28
decorative, 15 occupied, 8 unsigned, no aisles.

Roads/signs/crossings:

- **Yellow centreline** (#e8c33c, was white), **masked at junctions and
  zebras**: 682 dashes (was 810 drawn through intersections/crosswalks).
  University Avenue divided carriageways get no centre dashes.
- **Maumee repeat signs** by total named length (old rule keyed on the
  longest single OSM way, so the 1,308 m street had one sign at the far
  west): 47 street signs total, Maumee 4 including campus frontage
  (x -39, 216, 523), Thunder Drive 4. Boards shrunk 3.6→2.4 m wide
  (still larger than a real blade, for readability).
- **7 marked Maumee pedestrian crossings** at real junctions (University,
  Summit, Kinney, Saginaw, Darling, Superior, McKinley); 28 zebras
  total. Zebra bars symmetrically centred; intersection zebras set by
  cross-street width per arm; stop bars in advance in the approach lane;
  curb gaps at zebras/junction mouths; University Avenue junctions now
  treated (`unclassified` was excluded).
- Sign legends: STOP text on 0.92 m octagons (37, minor-approach
  priority — Maumee traffic is not stopped when a side street works),
  SPEED LIMIT 25/35 faces (27; values **assumed**, not surveyed),
  fluorescent yellow-green pedestrian diamonds (43 placed, was 2 yellow
  octagons), crossing bollards moved out of the desire line.
- Sidewalks by hierarchy (18 named streets, was 7): Summit, Moss,
  Saginaw, Elliot, West Gale, West Prospect, South Darling/Superior,
  South Kinney, Woodard, West Pleasant added. University Avenue gets
  only the outer sidewalk per carriageway (median ribbons removed).
- Lot signs: **35** (19 official + 16 unnamed polygons get generic
  PARKING boards), scored toward their own anchors so Lot 23/25 signs
  separate; readable face toward the street. Min clearance 0.44 m.
- Not done: per-road measured widths, lot entrance/driveway model,
  edge-line masking at junctions (ribbons remain continuous), full
  sidewalk network on all 32 streets, footway completion in the south
  athletics zone, car jitter/back-in variety.

## Area 5 — Sports, landmarks, infrastructure

- **ARC/Ice barrel fins (P0)**: capped cylinder sectors extended to the
  cylinder axis, hanging triangular fins 55 m (Ice) and 116 m (ARC)
  below the eaves through walls/ground. Now open-ended shells + shallow
  segment-of-circle end caps stopping at the eave chord, clamped inside
  footprint bboxes (Ice span 48/length 87 axis z; ARC span 69/length
  106.2 axis x). Audit: 4 end caps, bottom at eaves. Flat cap/units
  suppressed under barrels; Ice brick base shrunk inside the notched
  footprint (44×80).
- **Thunder Dome (P0)**: solid 64×2.2×52 base block filled the
  footprint; east/west ends walk-through; 8 internal posts. Now hollow
  perimeter base band + interior turf/line, colliders on all four sides
  (audit: 20 end colliders), internal posts removed, fixed THUNDER DOME
  lettering on the east end. Not resized: the 92,000 sq ft reference
  (≈8,547 m²) vs 3,328 m² code footprint discrepancy and the pitch
  straddle are documented, not invented away.
- **Stadium (P0)**: bench rows 4–5 were inside the solid stand box;
  press box floated ~0.6 m. Now five stepped terraces with benches on
  treads, back walls, collider chains (one r3.2 circle guarded 78 m),
  press box on 4 legs with glazed front + ZOLLNER STADIUM lettering,
  floodlight lamp grids (soft emissive, no blinding light), scoreboard
  fixed face with HOME/GUEST/clock blocks + collider chain.
- **Furth**: steps/cheeks/urns pulled north off the Maumee ribbon
  (southmost step edge ≈ z -401, was -398.4 inside the carriageway);
  doors on the south wall plane (were floating 2.6 m south of it);
  inscription lettering on the entablature; column/cheek colliders.
  Statue identity/position and satellite footprints remain unconfirmed.
- **Sports-hall signage**: fixed lettering planes on entrance-facing
  east walls (MTI CENTER — previously no MTI lettering anywhere — TRINE
  on ARC, KETNER SPORTS CENTER on Hershey, THUNDER ICE ARENA), replacing
  floating billboard sprites. Elevations are sensible placements, not
  surveyed. Hershey brick bands that sat inside the solid footprint
  were not rebuilt as fake wings.
- **Diamonds**: Jannen mound moved to regulation **18.44 m** on the
  home–2B axis (was 19.4 m at square centre), softball 13.11 m;
  warning-track arc actually built; backstop mesh arc with posts +
  colliders; foul poles; dugout collider chains along back walls;
  outfield fence posts + colliders; bleacher colliders.
- **Weaver**: penalty box 16.5 m deep (was 11), spot 11 m (was 7.5),
  six-yard box, 7.32 m goals on the goal line with nets/stanchions,
  bleacher at the pitch edge on a pad with colliders.
- **Tennis**: translucent net at regulation 1.07 m with tape on top
  (was solid box sunk underground, tape floating), doubles sidelines
  ±5.485 m, fence posts + south gate gaps + collider chains, south
  light masts. Court colours remain unconfirmed.
- **Water towers**: main tower collider added (was walk-through);
  braces/ladder follow leg taper in both landmark and detail passes;
  T-tower fixed T planes on four faces (was billboard sprite).
- **Entrance sign**: fixed TRINE UNIVERSITY lettering on both slab
  faces + stone cap (was floating sprite). Directional signs are fixed
  double-faced boards.
- **Banners/lamps**: 66 banners on 222 lamps (README's 71 corrected);
  banner shortened + wreath lowered so spans no longer overlap; gold T
  added to banner texture; string-light spans skip junctions/crossings.
- Bridge cables remain 1-px lines; deck/mast geometry unchanged
  (documented: mast in Thunder Drive ribbon, deck ends inside
  buildings — moving them risks gameplay/road breakage without a
  sourced plan). Railway deck/gates, practice-pitch identities,
  fence-network existence remain unconfirmed and were not invented.

## Appendix — building records summary

60 Campus Map locations: 34 building, 7 field/athletics, 19 parking.
187 footprints (54+ named incl. splits/inferred, rest unnamed Overture).
34/34 building locations: same-named footprint + primary entrance.
Inferred footprints (labelled in code): Quest Hall (new), Hershey/ARC
split at z=103, Best/Pellegrino split at x=282, Bock, SDI, Trine Family
34×22 m rectangle. Height overrides: 12, roof overrides: 13, dead: 0.
Glass curtain-wall: Best, Bock, SDI, James only. Palettes by primary
category incl. new Health and Services (Quest) and Engineering
(reachable via cats; footprint cats unchanged). Labels: exact-name
matching, relocation cap 15 m, audit max relocation 0 m. FAC: 19 child
POIs. Duplicate Lot 20: two official records/polygons, both signed and
parked (74 + 67 stalls); name-keyed logic still cannot distinguish them
beyond position — ids exist in data for future use.

## Verification evidence

- `npm run validate:campus` — passed: 60 locations, 187 footprints,
  287 road/path segments, cats 63/Tour 14/Engineering 4, FAC 19.
- `npm test` — 63/63 passed (7 files; party 15, campus 14 incl. new
  cats/FAC/height-record tests, multiplayer/scooters/input/emotes/rules
  unchanged and green).
- `npm run build` — passed (vite; chunk-size warning pre-existing).
- `npm run sim:headless` — passed: 8 modes, 8 characters (GLTF texture
  warnings are pre-existing headless-stub noise).
- `npm run audit:map` — passed, build ~3.8 s headless, 65,461 detail
  instances, 6,300 colliders. Key numbers quoted above come from this
  audit's JSON (`entranceDetails`, `parkingPolys`, `accessible`,
  `barrels`, `ponds`, `signFaces`, …).
- Protected systems untouched except version strings: party interior,
  menu, mobile input, music/radio, multiplayer, scooters, HUD layout
  (FAC labels capped separately; minimap dots restrained).

## Cannot / unconfirmed (honest limits)

- No visual/playtest verification of v0.35.0; placement/HUD/visual
  correctness is numeric only until the user's screenshot.
- Live map not visually re-inspected this pass; layer/FAC data comes
  from the official data files via the area reports.
- Quest Hall footprint, Bock/SDI shapes, splits, sign elevations, speed
  limits (25/35 assumed), tennis colours, statue identity, T-tower
  position/lettering, bridge landings, Thunder Dome plan/size, practice
  pitch identities, golf holes/cart paths, fence existence, bleacher/
  dugout/scoreboard exact positions, railway siding/gates: unconfirmed.
- Road widths, building heights, tree species/positions beyond surveyed
  points: estimates/lookups, not measurements.
- Lot 19 (17) and Lot 7 (22) stall counts are geometry-capped under
  strict aisle/street exclusion; forcing more would park cars on
  Elliot Drive/Saginaw Street.
- Accessible count (94) follows per-lot ADA scoping across 34 polygons;
  it is more blue paint than the old decorative 28 — deliberate, since
  reserved-and-signed was the requirement.
- Edge lines still run through junctions; no driveway/lot-entrance
  model; south campus footway network still sparse; interiors not
  modelled; multiplayer still avatars/chat/emotes only, two-browser
  public-party test still open; full-songs route still unchosen
  (previews are not full songs).
