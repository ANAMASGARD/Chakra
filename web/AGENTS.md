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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
