# TRINE: THE CHRISTMAS HEIST

A browser-based 3D stealth and objective game set in a stylized interpretation of Trine University's Angola campus.

**Current build:** `0.23.2` — current packaged pre-alpha baseline. The maximum-detail rendering and campus upgrade introduced in `0.23.0` is documented below.
**Target:** up to 12 players, desktop + mobile, seven game modes.

> This is a fictional game world, not a campus-navigation tool. The geometry is a simplified, non-surveyed game layout. Players should not use the game to trespass, enter restricted buildings, or approach real people.

## v0.23.2 — packaged baseline

- Release metadata is aligned across `package.json`, `package-lock.json`, `GAME_CONFIG`, and this README.
- GitHub Actions runs the campus-data validator before gameplay tests and the production build.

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

## v0.22.0 — full audit + fix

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

Since v0.4.0 the geometry is real map data, not hand-digitized estimates: building footprints and road/path centre-lines come from Overture Maps (OpenStreetMap / Microsoft ML Buildings, release 2026-12-16.0, ODbL), and place names, categories and positions come from Trine University's own campus-map data. Coordinates are in `src/game/campus-data.js` (1 game unit = 2 m horizontally, origin 41.6313N 85.0097W, X east, Z south). Building heights are plausible estimates, trees sit on green areas from aerial imagery rather than surveyed positions, and interiors are not modelled. This is still a stylized game world, not a navigation tool.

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
