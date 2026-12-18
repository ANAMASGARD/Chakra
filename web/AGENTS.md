# Chakra frontend

Read `../AGENTS.md` for the product goals and architecture. These rules apply to `web/`.

## Build for the candidate

- Make it obvious when the AI is listening, thinking or speaking. Show recording status separately.
- Explain who the AI is and what will be recorded. Wait for explicit consent before recording. Browser microphone permission alone is insufficient.
- Keep mute and end controls visible, keyboard accessible and clearly labeled. Explain how to recover from denied permissions or a dropped connection.
- Reuse the interview session on reconnect. Avoid duplicate room connections, audio playback and event listeners. Release media tracks when leaving.

## Keep the code simple

- Use the App Router, strict TypeScript, Tailwind CSS and Biome. Keep route-specific code near its page. Extract shared components when reuse is clear.
- Default to Server Components. Put `"use client"` only where interaction, browser APIs or LiveKit hooks require it.
- Use FastAPI for authorization, room tokens, interview state and scoring. Never expose provider secrets via `NEXT_PUBLIC_*` or client props.
- Show the server's deadline. A refresh must never restart the timer. Link scores to the supporting transcript timestamp.

## Verify changes

- From `web/`, run `npm run lint` and `npm run build`. Use `npm run dev` for local review.
- Check changed screens on narrow and wide displays. Test keyboard navigation, loading and error states.
- For voice changes, test interruption, refresh and reconnection in a test room. Report anything unverified.