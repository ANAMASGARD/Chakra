# Chakra’s bilingual video interviewer

## Outcome

A candidate sees Chakra AI ask one question, can interrupt in English or Hindi, and can still read that question while answering. If video fails, the same interviewer continues by voice. Recruiters can check the original words against the consented recording.

For example, Gaurav interrupts a question with “कृपया आगे से हिंदी में बात कीजिए।” Chakra stops speaking, explains the same question in Hindi and waits. An answer that includes “vector database” does not switch the conversation back to English. The language request changes neither the rubric nor the number of probes.

## Approaches and decisions

- **Selected by the user.** Offer only Mateo (default) and Zahra from the [Simli presets](https://docs.simli.com/api-reference/preset-faces). A custom portrait offers tighter control over appearance, but needs another asset and may require a paid account. Keep LiveKit, OpenAI and Gnani Prisma. Use Gnani Timbre v3 for speech synthesis.
- **Selected by the user.** If Simli is unavailable, continue by voice automatically. Waiting for video or asking the candidate to retry would consume interview time. A manual pause stops the conversation and recording but keeps the deadline.
- **Selected by the user.** The avatar may ask about a candidate’s projects and experience only with explicit candidate consent. Limit spoken details to what the question needs. Keep contact information and raw documents out of the avatar service.
- **Proposed integration.** Use [Simli’s Python LiveKit plugin](https://docs.simli.com/api-reference/livekit) in the existing dispatched worker. A second browser SDK connection would require separate tokens, synchronized audio, interruption logic and recording. The worker already owns those turns. Keep one browser room and one audible interviewer.
- **Selected by the user.** Candidates choose the interviewer at setup. Mateo (`99767950-9d68-4783-a305-9118006d3363`) uses Gnani Avinash. Zahra (`a6d08e06-038a-4b32-84ae-b02e0f0f1140`) uses Gnani Shivani. Preserve the selected pairing on resume and voice fallback. The supplied photo matches Mateo. Both voices use [Timbre v3](https://docs.gnani.ai/api/TTS/available-voices) and still need listening tests.

The existing recruiter workflow, verification, retrieval boundaries, rubric and human hiring decision remain in place. This change excludes avatar training, identity inference, candidate appearance analysis, extra model providers and paid plan upgrades. See the [integration research](../../research/simli-interviewer.md) for the version checks and source references.

## Candidate room

Desktop layout for the live stage in `web/app/invite`. The surrounding device checks stay separate.

```text
chakra    AI interview · AI Engineer                  Recording   18:42
┌──────────────────────────────────────────────┐  ┌──────────────────────┐
│ Chakra AI · Listening             ┌────────┐ │  │ Live transcript      │
│                                   │  You   │ │  │ Chakra AI      01:08 │
│        Live interviewer           └────────┘ │  │ What did you measure │
│                                              │  │ after the change?    │
│                                              │  │                      │
│   What did you measure after the change?     │  │ Gaurav         01:14 │
│                                              │  │ We measured the      │
│      Mute   Pause   Repeat   More   End      │  │ retrieval latency.   │
└──────────────────────────────────────────────┘  └──────────────────────┘
```

- Give the video roughly two thirds of the width. Keep the candidate preview in the top right clear of the interviewer’s face. Reuse the checked camera track, mirrored and silent. Omit it for an approved camera waiver.
- Use the lower portion of the video for a centered question over a dark fade. Keep it visible through the answer. Reserve the bottom row for accessible round [LiveKit controls](https://docs.livekit.io/frontends/agents-ui/media-controls/) with a distinct red End action. Leave the area below the call empty. Device settings and consent withdrawal remain easy to reach through More. End and withdrawal call Chakra’s existing endpoints before leaving.
- Use Geist with a Devanagari fallback, a white surface (#ffffff), navy text (#182139), muted text (#505d77), pale blue (#eaf1ff), active blue (#0066cc) and red (#c62828). Reuse the existing theme variables where possible. Keep the orange gradient on setup screens and use a quiet background to focus attention on the interviewer during the call. Show listening, thinking, speaking and connecting separately from the recording status and timer.
- Show the candidate’s verified display name from the authorized attempt, falling back to “You”. Never expose email, room IDs or names to other applicants. Align transcript text left. Follow new speech until the user scrolls back, then offer a return to the latest line. Narrow screens keep the question and controls visible with a compact transcript that expands in place. Preserve keyboard access, focus, reduced motion and readable text at zoom.

### LiveKit controls

Use the official [Agents UI control bar](https://docs.livekit.io/reference/components/agents-ui/component/agent-control-bar/) from the `@agents-ui` shadcn registry. Add only the required components under `web/components/agents-ui`, preserving existing shadcn settings. Adapt the bar to the existing RoomContext and prechecked tracks. Keep exactly one connection, one microphone, one audio renderer and one FastAPI token path. Hide chat input and controls that would publish a second camera or bypass screen-sharing rules.

Use the LiveKit microphone control and derive its state from the actual track. Disable unmute until ready. Use StartAudioButton if the browser blocks playback. Place Pause or Resume, Repeat and More in this same row. Pause is a Chakra action with server acknowledgment, distinct from media mute. Route the red disconnect action through the existing confirmation and end flow. Cancelling must leave the call intact. A confirmed end stops capture, finalizes the attempt once and cannot trigger the reconnect flow. Test both outcomes and a failed finalization request.

## Conversation and transcript

Keep Silero and one active Gnani Prisma v3 streaming recognizer configured for `en-IN` and `hi-IN`. Replace the English-only interviewer rule. Use OpenAI for the existing structured interview and Gnani Timbre v3 for speech. Use automatic synthesis for mixed input or set the supported language before a new utterance. Keep Hindi text in Devanagari with technical names intact.

Start in English. In automatic mode follow the latest substantive utterance using the reported language and the words themselves, retaining the previous language on ambiguous fragments. A clear spoken request in either language locks replies to that language until the candidate changes it. Persist the preference and latest language in the existing checkpoint. A control request alone, such as changing language or repeating a question, never counts as an answer. Preserve substantive answers that include a request. Constrain commands to these actions and apply existing prompt protections, time and topic rules in both languages.

Deliver speaker text to the verified candidate through targeted LiveKit messages. Restrict rendering to the authenticated worker and active attempt. Show interviewer text as it is spoken. Keep one pending question visible, replacing it only with a new question or its rephrasing. Cancel unspoken text on interruption. For candidate speech show a listening indicator, then publish each recognized phrase as soon as Gnani finalizes it. The installed plugin does not deliver partial words. Reconcile transient text with saved turns using stable IDs, remove stale drafts on reconnect and keep polling as recovery. Only saved, complete candidate answers can support a score. Preserve original language and verbatim timestamps.

Use voice activity detection to interrupt promptly. Flush queued avatar audio and lip movement as well as cancelling generation. Disable resuming false interruptions where the avatar output does not support it. Avoid a second greeting after any recovery.

## Media, privacy and recovery

1. Extend the existing consent disclosure to explain Simli’s role and the selected media capture. Version it so legacy attempts stay on their existing voice path. Keep transcript-only, audio and full screen choices. Only start the avatar after authorization and consent. Restrict its room grants and candidate track subscriptions so Simli receives only the interviewer audio needed to animate the face. Avoid room-wide transcript broadcasts. Verify isolation before enabling video. Use voice alone when isolation cannot be enforced.
2. Keep the worker lease alive during avatar setup without starting the timer or enabling the microphone. The active worker reports the actual interviewer audio identity separately from its lease identity. Validate that the identity belongs to this attempt and worker generation. Wait for the expected avatar tracks with a bounded timeout, choose one audio route, and start the consented recorder. Allow questions and microphone input only once ready. Start the original server deadline once.
3. In screen mode capture the monitor containing the interview. Use the visible webcam preview once, removing the second inset currently drawn in `session.ts`. Keep full-display checks, local framing checks and waivers. Tell candidates to select the interview display and verify the selected screen before starting. Exclude desktop sound. LiveKit Egress mixes only the candidate and active interviewer into private R2 segments. Audio-only mode records no screen. Transcript-only creates no media.
4. On avatar refusal, timeout, quota exhaustion or track loss, end that output, discard late callbacks and continue on direct Gnani audio for the rest of the attempt. Restore the orange and blue Chakra orb in the stage and transcript. It pulses with the active speaker’s audio level and respects reduced motion. The visible Voice only control and the More menu both switch off the avatar for the rest of this attempt. Keep the room, existing turn history, language, topic, pending question, retrieval scope and deadline. Switch the recording route by closing the old segment and waiting for the new one before speaking. Show a recovery state during the gap. If recording itself fails, retain the existing recovery pause and explain it. Never silently change consent.
5. Mute changes only microphone publication. Pause immediately cuts local capture, silences the interviewer and stops the current recording segment. Keep a visible countdown. Resume checks devices and requests screen sharing again when needed. Open a new segment under the original consent. Automatic pauses for device loss, tab hiding, connectivity and fullscreen stay in effect. End at the original deadline even during a pause. Stop all avatar, media and worker resources on exit.
6. FastAPI remains authoritative for consent, lease, active route, deadline, transcript and checkpoint. Guard updates against duplicate events, stale clients and stale workers. Keep the existing unique turn key, timestamp seek across segments, owner-only playback, deletion and 30-day expiration. Emit redacted timing and failure counters without candidate text or secrets.

## Personalized interview consent

Unchecked option, separate from recording permission, shown after verification and before an avatar session can start.

> I agree to use the video avatar. Simli processes Chakra AI’s spoken questions to animate the interviewer. These questions may mention my projects or technical experience. I can continue by voice without the avatar.

The server records the choice with the consent version for this attempt. Propagate it to the worker only through an authorized claim. Default to direct voice on refusal, missing consent or an older consent version. Keep the same role, rubric, authorized personalization and recording options. Rejoining cannot expand consent. Let the candidate turn off the avatar for the rest of the interview through More, preserving the existing option to withdraw from the interview entirely.

Before sending speech to Simli, limit references to concise technical details. Exclude personal names, contact details, links, credentials and raw document passages. Check the question before synthesis, including follow-ups, translated questions and repeats. If it cannot be safely phrased, ask a generic question about the same skill. Keep candidate media, raw retrieval results and the transcript outside Simli. Test denial, legacy attempts, consent withdrawal, worker replacement and candidates trying to make the interviewer repeat sensitive details.

## Edge cases from review

**Unfinished answers.** Proposed recovery rule for an interruption in capture during an answer. Preserve previously committed answers. Mark any available unfinished fragment interrupted and exclude it from scoring. Do not join text across the gap. Show that sound is reconnecting. Once capture is ready, ask for the unfinished point again in the same language without counting another probe. A completed answer already committed needs no repetition.

**Available minutes.** Proposed default is to try video when the configured account accepts the session, within the existing allowance. Continue by voice when the allowance ends. A known exhausted allowance, missing key or rejected request goes straight to voice. No automatic upgrade or purchase. If the avatar stops during a question, restate the unfinished question once after the voice route is ready.

## Setup and checks

After approval, review and install the requested official Simli skill globally. Add the compatible plugin using the agent’s locked environment. Keep `SIMLI_API_KEY` and `GNANI_API_KEY` in the worker. Missing Simli configuration keeps the selected Gnani voice available. Missing speech credentials must be surfaced before the interview clock starts. [Simli’s free tier](https://www.simli.com/pricing) allows one concurrent session and 50 minutes per month. Check available minutes and supported session and idle limits against the actual duration. Never assume that a 60-minute interview fits.

- Test the worker’s language changes, interruption, repeat and checkpoint recovery. Simulate refusal, late join, track loss during a question, duplicate callbacks, quota limits and a restart during fallback.
- Test consent, recording routes, pause and timeout, stale leases, duplicate turns, replay seeking, isolation and deletion in the API. Use disposable test data. Run locked checks and verify health.
- Run frontend install, lint, tests and production build. Check desktop and narrow layouts, long Hindi questions, keyboard controls, mute state, pause, refresh, end and denied permissions with fake devices.
- A live acceptance run needs the worker key, available service minutes and fresh authorization for provider use. With synthetic inputs, verify lips stop on interruption, a language switch, one webcam inset, transcript timing, automatic voice recovery and both voices in replay. Report observed latency and any untested cases separately. No previous rehearsal validates this change.

The builder may choose component boundaries, event payloads, migration details, measured timeouts and exact spacing. Keep access checks, consent, fallback and interview timing invariant. Leave changes unstaged until a separate Git request.
