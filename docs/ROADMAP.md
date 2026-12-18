# Development Roadmap

The work is sequenced so that each phase leaves the project in a playable state. The dates are intentionally not estimated; the order and acceptance criteria are the useful commitments.

## Phase 0 — Project foundation (current)

**Scope**
- Vite + Three.js project scaffold.
- Responsive menu and HUD.
- Stylized campus blockout and named landmarks.
- Third-person controller and desktop/mobile input.
- Local Christmas tree pickup/delivery loop.
- Kisko shrines, multi-power inventory, and radar prototype.
- Unit tests for shared gameplay rules.
- GitHub Pages workflow.

**Acceptance criteria**
- `npm install` completes without errors.
- `npm test` passes.
- `npm run build` creates `dist/`.
- Player can move, crouch, sprint, and look around.
- Player can find and pick up the tree.
- Player can enter the delivery ring and finish the objective.
- Player can collect two Kisko powers, switch active slot, and activate an ability.
- Radar activates every 10 seconds and is visible for 3 seconds.
- Layout fits desktop and mobile widths.

## Phase 1 — Better solo vertical slice

**Scope**
- Add simple AI practice seekers/targets and tag/rescue states.
- Add contextual interaction prompts, footsteps, and pickup/drop sound cues.
- Add tree drop/stolen/recover state and a clear tree carrier clue.
- Add in-world route hints and map/compass polish.
- Add audio settings, reduced-particle mode, and low graphics preset.
- Replace blockout building art with a small set of authored GLB assets.

**Acceptance criteria**
- A player can complete a full practice session without reading external instructions.
- Every interactable has a visible/accessible prompt.
- All buildings and objectives have collision that matches their visible footprints.
- Desktop and at least one iOS/Android test device meet the agreed frame-rate target.

## Phase 2 — Online parties and authoritative Christmas Heist

**Scope**
- Create Supabase project and apply reviewed schema/RLS.
- Add authentication/guest identity policy.
- Create/join party with room code and shareable invite link.
- Lobby roster, ready status, host controls, team balancing, wait-for-full option.
- Deploy authoritative WebSocket match service (recommended candidate: Cloudflare Durable Objects).
- Synchronize movement and game events for up to 12 players.
- Add server-side objective, collision, radar, Kisko, timer, scoring, and win-condition validation.
- Add reconnect and match result persistence.

**Acceptance criteria**
- Two or more separate browsers can join the same private party.
- All players see the same match phase and objective owner.
- 12 clients can stay in the same room under test conditions.
- A client cannot spoof speed, cooldowns, objective pickup, or victory.
- A disconnected player can reconnect within the grace period.

## Phase 3 — Classic Hide & Seek and Infection

**Scope**
- Mode rule engine and per-mode configuration.
- Hider/seeker roles, tag/capture, rescue, holding zone, and respawn policy.
- Infection conversion and survivor objective flow.
- Per-mode HUD and result scoring.

**Acceptance criteria**
- Both modes can be selected in the lobby.
- Server validates role-only interactions and victory conditions.
- Players can explain the objective from the in-game UI alone.

## Phase 4 — The Artifact and Traitor Mode

**Scope**
- Artifact spawn and rotating extraction points.
- Objective carry, steal, and clue system.
- Secret role assignment and private traitor tasks.
- Team-specific visibility and evidence UI.

**Acceptance criteria**
- Secret roles are never exposed in public state snapshots.
- All players receive the correct role-specific objectives.
- Artifact possession and extraction are authoritative.

## Phase 5 — Team Tag, progression, and customization

**Scope**
- Non-graphic team tag mode and score limit.
- XP, cosmetic unlocks, profiles, and match history.
- Character locker and saved loadout.
- Basic leaderboard and challenge system.

**Acceptance criteria**
- No paid gameplay advantage exists.
- Unlocks persist across devices/accounts.
- Moderation/report/block controls are available before broad public queues.

## Phase 6 — Beta hardening and release

**Scope**
- Performance, exploit, security, and accessibility audits.
- Real-device browser QA.
- Queue health, analytics, and support workflows.
- Content and branding review.
- Privacy disclosures, retention policy, and launch checklist.

**Acceptance criteria**
- All six game modes pass a repeatable test plan.
- Match server handles 12 players reliably.
- Public lobby moderation and reporting are implemented.
- Mobile and desktop builds pass smoke tests.
- No high-severity security issue remains open.

## Immediate next coding steps

1. Run the Phase 0 project locally and confirm the 3D scene on desktop and phone.
2. Fix any visual or control issues from that first playtest.
3. Add AI practice opponents and a drop/recover tree state.
4. Extract mode-independent rules into tested modules.
5. Create Supabase and a separate match-server project only when the local game loop is stable.
