# Bilingual video interviewer implementation plan

> Use the executing-plans workflow for this change. Keep changes unstaged.

**Goal** — Let a verified candidate choose Mateo (default) or Zahra and complete a bilingual, interruptible interview with consented replay.

**Architecture** — FastAPI owns the attempt, original clock, voice choice, recording segments and opt-in. The LiveKit worker uses Gnani Prisma, OpenAI and Gnani Timbre v3. Simli animates the selected interviewer. Next.js uses one room and LiveKit Agents UI.

**Spec** — [Design and interaction rules](../specs/2026-12-20-bilingual-video-interviewer-design.md) and [provider research](../../research/simli-interviewer.md).

## Global constraints

Retain existing consent scopes, waivers and 30-day recording expiry. Protect private media and never send candidate tracks to the avatar. Keep private keys on the worker. Test with synthetic data. No production release or billable rehearsal in this change.

## Review focus

- A stale tab cannot change consent, identity or the original deadline.
- A late Simli participant must never produce two audible streams.
- Losing video mid-question must preserve the pending question and language.
- A control request is never evidence. Quotes must retain their original language.
- The pause overlay must cover the whole video panel at 1366 × 800 and on small screens.

## Local verification

The browser ran with synthetic media and mocked interview HTTP responses against a local LiveKit server. The Python worker ran separately with a local LiveKit audio receiver in place of Simli. A forced disconnect mid-question produced the expected disconnect and buffer-clear errors on the dropped participant. The worker continued by voice and completed the same question. The API suite used disposable pgvector storage and simulated media services.

Verified the two preset choices, the reactive orb on manual and automatic fallback, English and Hindi captions, blocked audio recovery, retry after an interrupted opt-out, pause and resume, and a failed withdrawal across reload. Checked layouts at 320, 390, 1024 and 1366 pixels wide. Hosted lip sync, voice quality, late provider joins and a new R2 replay still require a provider rehearsal.

## 1. Attempt and recording contract

**Files** — `api/attempts.py`, `api/recordings.py`, `api/test_voice.py`.

- [x] Exercise two permitted interviewer values, invalid selections and legacy consent via the existing HTTP tests.
- [x] Save the choice and explicit avatar opt-in with versioned consent. Return the candidate name only on authenticated attempt reads. Persist the active output in the checkpoint independently of the worker lease.
- [x] Require an authorized worker to establish its route before starting. Rotate recording when switching from avatar to direct speech. Verify manual pause, resume and fallback preserve the deadline.

## 2. Agent and speech

**Files** — `agent/agent.py`, `agent/interviewer.py`, `agent/avatar.py`, `agent/test_interviewer.py`, dependency lock and environment example.

- [x] Test Hindi-only, code switching, mixed technical terms, repeats and interrupted answers.
- [x] Use a fixed face and voice pair per attempt. Limit language commands to conversation preferences. Screen questions for candidate names, contact information and copied passages before synthesis.
- [x] Connect the scoped Simli participant, gate speech until both tracks and recorder are ready and send captions privately to the candidate. Exercise startup failure, interruption and consent withdrawal with local fixtures.
- [x] Fall back to the same voice on the same connection and prevent stale outputs. Drain saved turns before cleanup.

## 3. Candidate experience

**Files** — `web/app/invite/`, `web/components/agents-ui/`, `web/public/interviewers/`, `web/tests/`.

- [x] Present exactly two options before starting. Keep separate avatar authorization and media choices.
- [x] Render the chosen avatar, one local preview, named live captions and a persistent question. Adapt LiveKit controls to the existing room and authenticated end flow.
- [x] Simulate a paused interview, blocked audio, refresh and recovery. Check 1366 × 800, narrow widths, scrolling and keyboard focus. Confirm the display capture has one webcam inset.

## 4. Verification and rollout

- [x] Run API Ruff checks and pytest with a disposable pgvector database. Verify the health endpoint, restricted playback, deletion and recording handoff.
- [x] Run locked agent import checks and unit tests. Run npm ci, lint, tests and production build in web.
- [x] Verify the UI in the browser. Record which checks use fake media and which use real services.
- [ ] Before a later release, test both voices, interruptions, language switching and replay in a separate authorized room. Release the compatible API first, then the agent, then the web client. Keep legacy voice sessions on their original consent.
