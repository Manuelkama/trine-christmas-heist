# Technical Architecture — TRINE: THE CHRISTMAS HEIST

**Version:** 0.1  
**Status:** Client prototype implemented; online backend proposed, not connected.

## 1. Architecture overview

The game separates the static browser client from online match services.

```mermaid
flowchart TD
  Browser[Desktop / Mobile Browser]
  Pages[GitHub Pages - Static Client]
  Three[Three.js Game Client]
  Auth[Supabase Auth]
  DB[Supabase Postgres]
  Lobby[Supabase Realtime - Lobby Events]
  Match[Authoritative Match Room - WebSocket]
  DO[Cloudflare Durable Object per Match]

  Browser --> Pages
  Pages --> Three
  Three --> Auth
  Three --> DB
  Three --> Lobby
  Three <--> Match
  Match --> DO
  DO --> DB
```

### Static hosting
GitHub Pages serves the Vite-built `dist/` directory. This is appropriate for the browser frontend but is not a multiplayer simulation host. It cannot keep authoritative match state running for connected players.

### Client technology
- **Vite** builds and serves the frontend in development and produces a static deployable bundle.
- **Three.js** renders the 3D campus, player characters, effects, minimap inputs, and camera.
- The prototype uses small vanilla JavaScript UI modules. React is deliberately deferred: a framework is not needed for the first gameplay slice and can be added if menu/lobby complexity grows.
- GLTF/GLB becomes the standard format for authored Blender models when custom art assets are added.

### Identity, profiles, and lobby metadata
Use Supabase Auth for accounts and Supabase Postgres for profiles, parties, match history, and cosmetic unlock metadata. Use Realtime Broadcast for low-latency lobby events such as ready status, player joined/left, party settings, and match start notification. Use Presence for low-frequency online/roster state, not for every player movement update. Supabase's current guidance distinguishes Broadcast for real-time messages from Presence for online state; Presence is not intended for high-frequency movement updates.

### Match simulation
Use one authoritative WebSocket room per match. Recommended candidate: Cloudflare Durable Objects with the WebSocket Hibernation API. The match room validates player movement, objective ownership, captures/tags, Kisko cooldowns, radar visibility, scoring, and victory conditions. Clients send inputs/intent; the server broadcasts snapshots and events. The client renders remote players by interpolating snapshots.

A single Durable Object per match gives that match a clear coordination point. Batch high-frequency messages rather than sending one frame per tiny input event. Start by testing a 12-player room at 10–20 authoritative state updates per second and tune based on real latency/performance measurements.

## 2. Repository layout

```text
trine-christmas-heist/
  index.html
  package.json
  vite.config.js
  src/
    main.js
    styles.css
    game/
      config.js
      world.js
      player.js
      input.js
      Game.js
      rules.js
      __tests__/rules.test.js
    ui/
      app.js
  docs/
    GDD.md
    ARCHITECTURE.md
    ROADMAP.md
  supabase/
    migrations/0001_initial.sql
  .github/workflows/deploy.yml
```

## 3. Client responsibilities

The client owns presentation, local input sampling, camera, animations, audio presentation, minimap rendering, and interpolation. It may predict its own movement for responsiveness, but the server's authoritative position is final. A client must not be trusted to award points, decide a capture, move the objective, grant a Kisko power, or declare a winner.

### Prototype status
Build `0.1.0` includes a local-only training loop. It has no account, party, network transport, or server authority yet. The main menu explicitly labels online party controls as Phase 2 to prevent a misleading impression of multiplayer support.

## 4. Server responsibilities

Each match room stores:
- Match ID, mode, map version, and start time.
- Connected participants and teams/roles.
- Player positions, velocity, movement state, stamina, status, and reconnect token reference.
- Objective state (tree/artifact owner, position, drop state, delivery progress).
- Kisko assignments, charges, cooldowns, and secret roles.
- Radar phase and visibility rules.
- Match clock, scoring, and final result.

The server validates all commands. Examples:
- `MOVE_INPUT`: clamp input magnitude, enforce max speed/acceleration, collision, map boundary, and allowed movement state.
- `INTERACT`: confirm range, line-of-sight if required, object availability, and role eligibility.
- `USE_ABILITY`: confirm assignment, cooldown, charge, range, and effect restrictions.
- `CAPTURE`: confirm team role, range, protection state, and target status.
- `DELIVER_OBJECTIVE`: confirm carrier, delivery zone, and objective phase.

## 5. Networking model

### Message types
Client → match room:
- `JOIN_MATCH`
- `READY`
- `INPUT` (sequence number, normalized movement axes, sprint/crouch/jump flags)
- `INTERACT` (target reference, action)
- `USE_ABILITY` (selected slot)
- `CYCLE_ABILITY`
- `EMOTE`
- `LEAVE_MATCH`
- `PING`

Match room → clients:
- `WELCOME` (player ID, match ID, roster, initial state)
- `ROSTER_UPDATE`
- `STATE_SNAPSHOT` (server tick, positions, player state visible to this team)
- `GAME_EVENT` (pickup, drop, capture, rescue, ability, radar pulse, score)
- `PRIVATE_EVENT` (secret role/power assignment sent only to the authorized player)
- `MATCH_PHASE`
- `MATCH_RESULT`
- `RECONNECT_ACCEPTED`
- `ERROR`

### Update rates (initial targets)
- Input capture: browser frame rate; send at a bounded cadence.
- Authoritative simulation: 20 ticks/second starting target.
- Snapshot broadcast: 10–20 updates/second, with batching and delta compression evaluated during load test.
- Lobby events: event-driven, not frame-driven.
- Presence: join/leave/ready state, not coordinates.

### Prediction and interpolation
- Local player: predict input immediately, reconcile to authoritative snapshots using a correction threshold and smoothing.
- Remote players: interpolate between timestamped snapshots, with a small buffer to absorb jitter.
- Objective state: server authoritative; client may animate predicted pickup only after a server acknowledgment.
- Radar/secret information: server decides what each user is allowed to see before constructing a team-specific event/snapshot.

## 6. Supabase data model (persistent metadata)

Proposed entities:
- `profiles`: user display name, avatar choice, XP, level, timestamps.
- `parties`: party code, host, visibility, max seats, selected mode, settings, lifecycle status.
- `party_members`: party/user membership, join time, ready state, lobby role.
- `matches`: mode, map version, party reference, start/end times, winning side, result summary.
- `match_players`: profile, match, team/role, selected cosmetic, personal stats, result.
- `cosmetic_unlocks`: user, cosmetic ID, unlock source, timestamp.
- `reports`: moderation reports with restricted access and retention policy.

RLS principles:
- A user can read/update their own profile with an allowlisted set of columns.
- A user can read party roster information only for parties they belong to or public party listings.
- A user cannot directly set XP, result, Kisko assignment, team outcome, or match winner.
- Match results are written by a trusted server/Edge Function/service credential, never from the public browser key.
- Secret role/power assignments are not stored in public-readable rows.
- The service-role key and server secrets remain only in backend environment configuration.

## 7. Security and anti-cheat

- Validate all movement and interactions server-side.
- Enforce speed, acceleration, stamina, collision, map boundary, and action cooldowns.
- Use server timestamps for radar and match timers.
- Use short-lived signed join/reconnect tokens.
- Rate-limit room creation, joins, chat, and ability commands.
- Use Supabase RLS for persistent metadata; do not rely on UI hiding to secure data.
- Do not expose the hidden traitor, Kisko holder, or opponent-only information to unauthorized clients.
- Keep a minimal audit trail for match results and moderation, with retention rules.

## 8. Database migration and environment

`supabase/migrations/0001_initial.sql` will define the tables and baseline policies once Phase 2 work begins. Apply it to a new Supabase project only after reviewing the policies and testing them with separate user accounts.

Client environment variables, when needed:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

These values are not included in the current prototype. A publishable/anon client key is not a substitute for server authorization. Never put service-role or secret keys in Vite variables because Vite exposes client variables in the built bundle.

Match server environment:
- Durable Object binding and migration.
- Auth token verification configuration.
- Supabase server credentials (secret/service role) in protected server environment only.
- Allowed origins and rate limits.

## 9. Hosting and deployment

### GitHub Pages workflow
The included GitHub Actions workflow:
1. Checks out `main`.
2. Sets up Node 22.
3. Installs npm dependencies.
4. Runs rules tests.
5. Builds the Vite app with the project path as the Vite base.
6. Uploads `dist/` and deploys it to GitHub Pages.

The repository's Settings → Pages source must be set to **GitHub Actions**. The project URL becomes visible after a successful deployment.

### Important distinction
A deployed Pages link can serve the solo prototype. Online matches do not become available until the separate backend is deployed and configured. The current UI intentionally says that party creation is coming in Phase 2.

## 10. Reliability and observability

- Reconnect grace period target: 20 seconds.
- On brief disconnect, retain player slot and server state; return to same match if token is valid.
- On match-room failure, close gracefully and return players to lobby/results with an error code.
- Record client errors, load failures, FPS buckets, ping, server tick time, message size, and disconnect reason.
- Avoid storing raw chat content longer than necessary; make moderation/retention policy explicit.

## 11. Test strategy

### Unit tests
- Team balancing.
- Kisko holder count.
- Radar timing window.
- Delivery radius.
- Ability cooldown/eligibility.
- Match state transitions and scoring.

### Integration tests
- Two clients join the same private party.
- Host starts a match at minimum player count.
- Players receive correct team and secret role data.
- Tree pickup/drop/delivery resolves once on server.
- Kisko cooldown cannot be bypassed by client time changes.
- A reconnect returns a player to the same match.

### Load and latency tests
- 12 clients in one room.
- 20 Hz input/simulation target under test.
- Packet loss, jitter, and mobile network changes.
- No unauthorized map visibility or secret-role leakage.

### Browser/device tests
- Desktop Chrome/Edge/Firefox/Safari.
- iPhone Safari and Android Chrome.
- Low/mid-range device graphics settings.
- Touch controls, safe areas, orientation changes, and viewport scaling.

## 12. Technical risks and mitigations

| Risk | Mitigation |
|---|---|
| 3D performance on mobile | Low-poly art, instancing, reduced shadows/particles, quality presets |
| Campus geometry feels inaccurate | Playtest routes; revise hand-authored footprints using campus references |
| Client-side cheating | Authoritative server validates all competitive actions |
| Supabase Realtime used as a game tick bus | Keep it for lobby/state metadata; use a WebSocket match room for simulation |
| Browser disconnects | Reconnect tokens and server-owned match state |
| Room fill times | Private parties, minimum-player start, queue timeout, party-preserving matchmaking |
| Hidden information leaks | Team-specific snapshots and private role/power events |
| GitHub Pages mistaken for backend | Clearly separate static hosting from match server in docs and UI |

## 13. References

- Three.js docs: https://threejs.org/docs/
- Supabase Realtime: https://supabase.com/docs/guides/realtime
- Supabase Presence: https://supabase.com/docs/guides/realtime/presence
- Cloudflare Durable Objects WebSockets: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- GitHub Pages: https://docs.github.com/en/pages
- Trine University campus map: https://www.trine.edu/campus-life/images/2022-campus-map.pdf
