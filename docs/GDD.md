# TRINE: THE CHRISTMAS HEIST
## Game Design Document — Version 0.1

**Status:** Pre-alpha / first playable slice  
**Genre:** Third-person multiplayer stealth, hide-and-seek, objective heist  
**Platforms:** Desktop and mobile browsers  
**Target match size:** 4–12 players  
**Visual direction:** Semi-realistic, stylized 3D  
**World:** Fictionalized, custom 3D interpretation of Trine University's Angola campus  
**Primary experience:** Social, tactical, playful campus competition built around stealth, deception, quick decisions, teamwork, and secret powers.

---

## 1. High concept

Christmas is approaching at Trine University, but the campus Christmas tree has vanished. Players split into teams and compete to find, hide, steal, protect, and deliver the tree. The campus is the arena. Short radar sweeps, clues, noise, environmental events, capture mechanics, and secret Kisko powers create moments of discovery and misdirection.

The game is designed as a browser game: players open a URL, join or create a party, and play without installing a native application. GitHub Pages hosts the static client. A separate online service will host matchmaking data and authoritative multiplayer sessions.

### One-sentence pitch
A cinematic third-person campus heist where friends hunt each other through a snowy university, steal a Christmas tree, and turn the tide with hidden Kisko powers.

### Design pillars
1. **Recognizable place, playable fiction.** A simplified custom 3D Trine-inspired campus with named landmarks, readable routes, and no need to model interiors.
2. **Information is power.** Radar, footprints, sound, decoys, and clues reveal partial information rather than permanently exposing opponents.
3. **Fast social matches.** A lobby-to-match flow that supports friend parties, public matchmaking, and quick rematches.
4. **Abilities create stories.** Kisko powers are secret, limited, and situational; they should create clever reversals, not guarantee wins.
5. **Browser first.** Low-friction play, responsive desktop and phone controls, and performance budgets appropriate for ordinary devices.
6. **Fair and safe fiction.** Game capture/tag actions are non-graphic; the game does not track real players on campus or encourage real-world trespass.

## 2. Product goals and non-goals

### Goals
- Deliver one fun and understandable core loop before expanding to six modes.
- Support up to 12 players in the target online architecture.
- Make both solo practice and group play accessible from a web link.
- Build a modular system so modes share the same map, controller, lobby, abilities, UI, and scoring.
- Make the campus recognizable through building names, roads, green areas, and athletic landmarks.
- Keep the first release free of pay-to-win progression.

### Non-goals for the first playable release
- A precise architectural survey or navigational replica of campus.
- Walkable building interiors.
- Real-world GPS, geofencing, or AR gameplay.
- Voice chat, proximity voice, clans, ranked matchmaking, or player trading.
- Realistic weapons or graphic violence.
- A monetization system.
- All six modes being production-ready in the first build.

## 3. Target players and session design

**Primary audience:** Groups of friends, students, and casual competitive players who enjoy hide-and-seek, party games, social deduction, and short objective-based matches.

**Session length:** 6–10 minutes per match, plus a short lobby and results screen. The default Christmas Heist round is 8 minutes. Target 2–4 matches in a casual 30-minute session.

**Match capacity:** 4-player minimum for public matches, 12-player maximum. Private parties may start with 4 or more players. The host may start a private match before the room reaches capacity.

**Player identity:** Display name, selected avatar/cosmetic, team color, and a short player ID. No personal location data is collected by the game.

## 4. Fiction and tone

The campus has entered a playful Christmas emergency. The missing tree has become the centerpiece of a friendly rivalry. The tone is mischievous, cinematic, wintery, and slightly mysterious—not horror. The visual world uses snow, warm windows, Christmas lights, fog, and dramatic but readable nighttime lighting.

All conflict occurs between fictional game characters. The “tag,” “capture,” and “elimination” vocabulary is abstract and non-graphic. No realistic weapon simulation is required.

## 5. Core loop

1. **Enter the lobby.** Choose public matchmaking or create/join a private party.
2. **Prepare.** Select a mode, character cosmetic, and optional match settings.
3. **Spawn.** Players receive teams, roles, and a safe spawn location.
4. **Gather information.** Search landmarks, watch routes, listen for sounds, and use short radar pulses.
5. **Act.** Hide, seek, tag, rescue, carry, steal, sabotage, or complete objectives depending on mode.
6. **Use Kisko.** Discover or receive a hidden ability and decide when to activate it.
7. **Resolve.** The match ends on objective completion, time expiration, or a mode-specific win condition.
8. **Reward and rematch.** Award XP, cosmetics progress, and match stats; return to lobby.

## 6. Campus world and map design

### Map philosophy
The world is a custom stylized 3D environment. Building placement and proportions are hand-authored game coordinates, not surveyed coordinates. Buildings are recognizable blocks with readable silhouettes, signage, doors, windows, lighting, and collision boundaries. Most interiors remain inaccessible. The map is intentionally smaller than the physical campus to keep travel time and player encounters appropriate for an 8-minute match.

The map reference is Trine University's published 2022 campus map. It provides an illustrated overview and a list of campus facilities. Names in the game should be reviewed against current university naming before a public launch. Do not reproduce Google Maps tiles, imagery, or 3D assets as textures; use original models and a properly licensed dataset if a more accurate geography layer is later required.

### Landmark set for the first map
- Best Hall of Science
- Jim and Joan Bock Center for Innovation and Biomedical Engineering
- Keith E. Busse / Steel Dynamics Athletic and Recreation Center
- Cameron Hall / Platt Hall
- Hershey Hall / Ketner Sports Center
- MTI Center
- Widmann Hall
- Shambaugh Hall
- Forman Hall / Trine Welcome Center
- C.W. Sponsel Administration Center
- Taylor Hall of Humanities
- T. Furth Center for Performing Arts
- Rick L. and Vicki L. James University Center
- Fawick Hall
- Reiners Hall / Stadium Hall
- Practice fields, tennis courts, baseball/softball areas, green spaces, roads, paths, parking edges, and landscaped routes.

### Play-space zones
- **Central academic core:** Building clusters and connecting footpaths; best for short line-of-sight breaks.
- **Student-center plaza:** A readable objective and rally location; main delivery point in the first mode.
- **Athletics area:** Wider open routes, larger building silhouettes, and longer sight lines.
- **Arts corridor:** A good location for artifact or extraction modes.
- **Residential edge:** More cover and branching paths, but no simulation of private building interiors.
- **Perimeter paths:** Navigation boundaries and long rotations; no off-campus pursuit.

### Map rules
- Show a world boundary that is obvious in the UI and in-world.
- Never place objectives inside a real restricted or unsafe area.
- No game mechanic should require entering a physical building or approaching a real person.
- All geometry is for an abstract fictional match instance; it is not a live campus map.
- Every building that blocks movement must have server/client collision geometry consistent with the rendered geometry.

## 7. Player controller and camera

### Camera
Third-person over-the-shoulder camera. The default camera follows behind the avatar, with mouse drag or touch drag controlling yaw. Pitch is clamped to preserve readability and avoid looking directly through the ground or straight overhead. The camera should ease toward its target and avoid hard clipping through building geometry.

### Movement states
- Walk: base movement, normal sound radius.
- Sprint: faster movement, stamina consumption, louder footsteps.
- Crouch: slower movement, reduced visibility/noise.
- Jump: low obstacle traversal; not a parkour system.
- Carry: reduced speed and increased sound/visibility cues.
- Tagged/captured: short non-graphic incapacitation or holding state according to mode.

### Proposed movement targets
| Parameter | Starting value |
|---|---:|
| Walk speed | 8 game units/s |
| Sprint speed | 12.5 game units/s |
| Carry speed multiplier | 0.74 |
| Crouch speed multiplier | 0.43 |
| Interaction radius | 3.2 game units |
| Sprint stamina | 100 points |
| Sprint drain | 25 points/s |
| Stamina regeneration | 17 points/s |
| Camera follow distance | 10.5 units |

These are tuning starting points, not final balance values. The server must own movement and action validation in multiplayer.

### Collision and navigation
- Players cannot pass through building collision volumes or the map boundary.
- Doors are visual cues only until an explicit accessible shortcut mechanic exists.
- No climbing roofs or entering off-limit structures.
- Use simple low-cost collision geometry, not full visual mesh collision.
- Character motion must feel responsive on touch screens; avoid requiring precise keyboard-like inputs.

## 8. Main mode: Christmas Heist

### Setup
- 4–12 players.
- Two teams: **Keepers** and **Seekers**.
- Default team split is balanced as evenly as possible.
- One Christmas tree is hidden at one of several approved map spawn points.
- Keepers begin closer to the tree and receive a brief setup window to hide or reposition it.
- Seekers begin at a different spawn cluster and receive the same match duration.

### Objective
Seekers must locate the tree, take possession, and deliver it to the marked extraction zone (the James University Center plaza in the first map layout). Keepers win by preventing delivery until time expires or by returning the tree to a valid hide area after it is dropped.

### Core object rules
- The tree is a shared world object with one authoritative carrier at a time.
- A player picks it up with Interact when within interaction radius.
- The carrier moves at 74% of normal walk/sprint speed and cannot use Phantom.
- The carrier can drop the tree; dropped trees can be recovered by either team.
- Tree carrier receives a visible but not necessarily exact periodic clue to opponents.
- Two Keepers may escort the carrier in a cooperative variant only if a future balance test shows delivery is too difficult.
- Delivery succeeds when the carrier reaches the extraction radius and completes the interaction/hold action.

### Win conditions
- Seekers win by delivering the tree before the timer expires.
- Keepers win if the timer expires without successful delivery.
- A disconnect does not automatically award a win; the match continues if at least one active player remains on each relevant side.
- If all players on one team disconnect, the server resolves the match using the mode's explicit abandonment rule.

### Default settings
| Setting | Default |
|---|---:|
| Match duration | 8 minutes |
| Minimum players | 4 |
| Maximum players | 12 |
| Radar interval | 10 seconds |
| Radar reveal duration | 3 seconds |
| Kisko slots per player | 2 inventory slots |
| Kisko holders in a full match | 3 hidden holders maximum |
| Capture protection | 5 seconds after rescue/respawn |
| Delivery radius | 5.8 game units |

### Radar mechanic
A radar pulse occurs every 10 seconds and reveals opponents for 3 seconds. The map should show approximate locations rather than exact coordinates by default. The pulse is an information window, not permanent tracking. Abilities and environmental conditions can modify detection. A player's location may be hidden by Phantom, EMP, or a map-specific countermeasure. The server determines what each team is permitted to see.

## 9. Kisko: hidden power system

Kisko is a rare secret-power system. Multiple Kisko holders may exist in a match, and more than one ability type can be active at once. In the default 12-player match, use up to three hidden holders. For smaller matches, scale holders down at roughly one per four players. The server assigns powers; the client must not decide who secretly has one.

### Power roster
| Power | Core effect | Starting tuning |
|---|---|---|
| Phantom | Become harder to see for a short period | 5 seconds; blocked while carrying tree |
| EMP | Disrupt enemy tracking in an area | 8 seconds; 48-second cooldown |
| Rift | Short forward blink | 10 units; 38-second cooldown |
| Guardian | Shield against one tag/capture attempt | One charge; 55-second cooldown before reactivation |
| Decoy | Leave a false radar signature | 4 seconds; 44-second cooldown |
| Pulse | Reveal nearby opponents to the holder's team | 3 seconds; 50-second cooldown |

### Acquisition and use
- Kisko can be assigned secretly at match start or discovered at randomized shrines, depending on the match settings.
- A player may carry up to two power charges/slots.
- Q activates the selected power; R cycles the selected slot on desktop. Mobile receives an equivalent touch control.
- Each ability has a server-enforced cooldown and eligibility conditions.
- Abilities should have readable audiovisual feedback and clear counterplay.
- Kisko is not purchasable and cannot be bought with real money.

### Balancing principles
- A power creates an opportunity, not a guaranteed victory.
- No ability should permit movement through solid buildings or map boundaries.
- Server validates cooldown, range, target, and effect.
- Avoid stacking multiple speed/teleport effects into an exploit.
- Do not reveal the holder's identity through UI unless the ability is intentionally discovered.

## 10. The other five modes

All modes share the same lobby, player controller, campus, Kisko framework, team system, scoring, and anti-cheat validation.

### 10.1 Classic Hide & Seek
One or more seekers hunt hidden players. Hiders win by surviving until the timer ends; seekers win by tagging all hiders before time expires. Seekers receive limited radar charges; hiders receive hiding and misdirection tools. Captured hiders enter a holding state or become spectators according to round length.

### 10.2 Infection
One or two players begin infected. Infected players tag survivors, who then join the infected team after a short respawn or transformation sequence. Survivors win by completing a small objective chain or surviving to the timer; infected win if all survivors are converted. The mode should remain quick and readable, with no graphic transformation.

### 10.3 The Artifact
A single artifact spawns at one of several landmarks. Players or teams must secure it and deliver it to a rotating extraction point. The artifact can be dropped, stolen, and tracked. Carrying it creates a periodic clue. The first successful extraction wins; otherwise the team holding the artifact at timer expiry wins by score/hold time.

### 10.4 Traitor Mode
Teams receive a shared objective, but one or more players are secretly assigned as traitors. Traitors sabotage objectives, misdirect teammates, and complete covert tasks. Non-traitors win by finishing objectives or identifying the traitor through evidence. Traitors win by preventing completion or satisfying their covert victory condition. Keep the secret-role count proportional to match size.

### 10.5 Team Deathmatch / Tag
Use non-graphic tagging rather than realistic weapon combat. Teams score points by tagging opponents. Tagged players respawn after a short delay with temporary protection. The match ends on score limit or time. Kisko can be enabled or disabled as a match option. This mode should be optional and must not use realistic violence or weapons.

## 11. Matchmaking, party, and lobby

### Entry paths
- **Create Party:** Host chooses private/public, mode, match length, and optional rules; receives a shareable link and six-character room code.
- **Join Party:** Enter a room code or open a valid invitation link.
- **Find Match:** Join a public queue filtered by mode and region.
- **Practice:** Start a solo training instance; no account required for the initial prototype.

### Lobby states
`OPEN → WAITING → READY_CHECK → COUNTDOWN → IN_MATCH → RESULTS → OPEN`

### Party requirements
- Maximum 12 players.
- Minimum 4 for standard matches.
- Host may start at minimum size; public queue may wait up to a defined queue timeout.
- A party may choose to wait for a full room or start once the minimum is reached.
- Teams are balanced automatically; host cannot secretly alter competitive team assignment after start.
- Display ping/connection quality, ready status, team, and host indicator.
- Provide reconnect for short network interruptions using a secure session token.
- Do not let late players join active competitive matches except as spectators if enabled.
- On host disconnect, elect a new host for lobby controls; match simulation remains server-authoritative.

### Public matchmaking policy
- Queue by mode, region, and party size.
- Never split a party.
- Fill open seats with solo players or smaller parties.
- Respect private-room settings and block lists.
- Avoid skill rating until there is enough player population to justify it.

## 12. Progression, cosmetics, and rewards

### First public version
- XP for participation, winning, objective completion, rescues, teamwork, and discoveries.
- Level-based cosmetic unlocks only.
- Daily/weekly challenges may be added after retention testing.
- Match history stores mode, result, score, and selected cosmetic.

### Cosmetic categories
- Winter jackets, coats, hats, scarves, masks, backpacks, emotes, victory poses, and harmless footstep effects.
- Tree ornaments are a mode-specific cosmetic reward.
- Cosmetic variants must preserve hitbox consistency and player readability.

### Fairness
No paid power, paid cooldown reduction, paid tracking advantage, or loot box that affects gameplay. Any future monetization must be cosmetic-only and clearly disclosed.

## 13. UI/UX specification

### Main menu
- Play / Practice
- Create Party
- Join Party
- Find Match
- Game Modes
- Character Locker
- How to Play
- Settings

### Lobby UI
- Room code and invite link
- Mode and options
- Player roster (up to 12)
- Ready state and teams
- Host controls
- Start / wait-for-full controls

### In-match HUD
- Main objective and short objective status
- Match timer
- Minimap/radar state
- Kisko inventory and selected ability
- Stamina
- Team/player indicators
- Context prompt for Interact
- Minimal notification/toast system

### Results UI
- Winning team/player
- Objective result
- XP and rewards
- Personal contribution (rescues, tags, time carrying objective, clues)
- Rematch, lobby, or leave actions

### Accessibility
- Adjustable camera sensitivity.
- Remappable desktop controls.
- Touch control layout and size options.
- Colorblind-safe team indicators using icons and labels, not color alone.
- Reduced snow/particle mode and reduced camera shake.
- Clear text labels and subtitles for important audio cues.
- UI scaling for small screens.
- Avoid flashing effects; cap radar flash intensity.

## 14. Audio and visual direction

### Visual art
- Semi-realistic, slightly stylized low-to-mid-poly environment.
- Brick campus architecture with restrained material variety.
- Snow accumulation on roofs, paths, and lawns.
- Warm window lighting, campus lamps, Christmas lights, and soft atmospheric fog.
- Third-person characters with readable silhouettes and simple winter clothing.
- Strong contrast between interactive objectives (gold), Kisko (violet/ice), player/team states, and neutral campus objects.

### Audio
- Footsteps vary by surface and crouch/sprint state.
- Tree pickup/drop and carrier cue.
- Radar sweep sound with clear three-second duration cue.
- Unique Kisko activation and cooldown-ready cues.
- Distance-based environmental ambience, wind, subtle campus hum, and holiday music.
- Audio cues should never be the sole way to understand an objective; provide visual and caption alternatives.

## 15. Platform and performance targets

- Desktop: modern Chrome, Edge, Firefox, and Safari where supported by the rendering stack.
- Mobile: modern iOS Safari and Android Chrome.
- Initial target: 60 FPS on a typical desktop; 30 FPS minimum target on supported mid-range phones.
- Use low-cost collision volumes and GLTF assets with compressed textures/geometry where appropriate.
- Dynamic resolution or reduced shadow/particle settings on mobile.
- Limit draw calls with instancing and shared materials.
- Provide a low graphics mode and a fallback message for unsupported WebGL contexts.

## 16. Safety, privacy, and moderation

- Fictional game map only; no real-world GPS or live location access.
- No gameplay instruction that encourages trespass, stalking, harassment, or entering restricted facilities.
- No realistic weapons or graphic depictions.
- Public lobbies require basic report/mute/block and profanity handling before open launch.
- Collect the minimum account and gameplay data necessary.
- Keep credentials and service-role secrets server-side; never put them in the static client.
- Apply rate limits to party creation, join codes, chat, and match actions.
- Retain moderation logs only under a published retention policy.

## 17. Analytics and success measures

Track aggregate, privacy-conscious metrics:
- Time from link open to first match.
- Lobby fill rate and queue time.
- Match completion rate.
- Mode selection share.
- Average match length.
- Objective completion rate by mode/team.
- Disconnect/reconnect rate.
- FPS and crash/error rates by device class.
- Kisko usage and win-rate impact by ability.

Do not treat raw playtime as the only success metric. The game should be easy to start and fun with friends.

## 18. Release scope

### Prototype 0.1 (current starter)
- Local solo training.
- Stylized 3D campus blockout.
- Third-person controller.
- Randomized Christmas tree and delivery loop.
- Kisko shrines and prototype powers.
- Radar pulse and minimap.
- Responsive desktop/mobile controls.
- GitHub Pages workflow.

### Alpha 0.2
- Real party creation and room codes.
- Lobby roster and ready states.
- WebSocket match room with server-authoritative movement/objectives.
- 4–12 player Christmas Heist.
- Reconnect, team balancing, timer, and results.

### Alpha 0.3
- Classic Hide & Seek and Infection.
- Tag/capture, rescues, respawns, and role-specific UI.

### Beta 0.4
- Artifact and Traitor modes.
- Kisko rebalance and anti-exploit work.
- Character customization and persistence.

### Release candidate 1.0
- Team Tag, leaderboards, moderation features, performance polish, device QA, privacy review, and production telemetry.

## 19. Open design decisions for later testing

These are intentionally left as tuning decisions rather than hidden assumptions:
- Whether Keepers can move the tree during setup or only hide its original spawn.
- Whether the tree carrier is revealed to all opponents or only by periodic clue.
- Whether captured players wait in a holding zone, can be rescued, or respawn.
- Whether Kisko is assigned at match start, discovered at shrines, or varies by mode.
- Whether private parties can start below four players for a custom practice match.
- Whether public queues use a fixed regional server or latency-based assignment.
- Whether the map uses a daytime/nighttime variant after the first balanced map is stable.

## 20. Reference material

- Trine University — 2022 Campus Map PDF: https://www.trine.edu/campus-life/images/2022-campus-map.pdf. Used for building names and broad campus reference only.
- Three.js Documentation: https://threejs.org/docs/. Used for the browser 3D renderer and scene graph.
- Supabase Realtime Documentation: https://supabase.com/docs/guides/realtime. Used for lobby events and presence patterns.
- Cloudflare Durable Objects WebSocket guidance: https://developers.cloudflare.com/durable-objects/best-practices/websockets/. Used as an authoritative per-room multiplayer service option.

---

**Design status:** This GDD is the baseline for implementation. Gameplay numbers should be changed through playtesting and configuration rather than scattered hard-coded values.
