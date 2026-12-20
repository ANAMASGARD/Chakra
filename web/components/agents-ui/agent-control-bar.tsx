"use client";

import {
  Ellipsis,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  ShieldX,
  VideoOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AgentDisconnectButton } from "./agent-disconnect-button";
import { AgentTrackToggle } from "./agent-track-toggle";

// Use the checked microphone and the interview's authenticated lifecycle.
// The room must never publish a second camera or toggle a required screen share.
type Props = {
  className: string;
  paused: boolean;
  busy: boolean;
  ready: boolean;
  micEnabled: boolean;
  micPending?: boolean;
  onMicChange?: (enabled: boolean) => void;
  onPause: () => void;
  onRepeat?: () => void;
  onDevices?: () => void;
  onVoiceOnly?: () => void;
  onEnd: (withdraw?: boolean) => void;
};

export function AgentControlBar({
  className,
  paused,
  busy,
  ready,
  micEnabled,
  micPending,
  onMicChange,
  onPause,
  onRepeat,
  onDevices,
  onVoiceOnly,
  onEnd,
}: Props) {
  const micLabel = micEnabled ? "Mute microphone" : "Unmute microphone";
  const pauseLabel = paused ? "Resume interview" : "Pause interview";
  return (
    <fieldset className={className} aria-label="Interview controls">
      <AgentTrackToggle
        source="microphone"
        pressed={micEnabled}
        pending={micPending}
        disabled={!ready || micPending}
        aria-label={micLabel}
        title={micLabel}
        onPressedChange={onMicChange}
      />
      <Button
        size="icon"
        aria-label={pauseLabel}
        title={pauseLabel}
        disabled={busy || !(paused || ready)}
        onClick={onPause}
      >
        {paused ? <Play /> : <Pause />}
      </Button>
      <Button
        size="icon"
        aria-label="Repeat question"
        title="Repeat question"
        disabled={!ready || !onRepeat}
        onClick={onRepeat}
      >
        <RotateCcw />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={busy}
          aria-label="More options"
          title="More options"
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="center"
          side="top"
          sideOffset={12}
          className="w-max p-1.5"
        >
          {onVoiceOnly && (
            <DropdownMenuItem onClick={onVoiceOnly}>
              <VideoOff />
              Turn off interviewer video
            </DropdownMenuItem>
          )}
          {onDevices && (
            <DropdownMenuItem onClick={onDevices}>
              <Settings2 />
              Check devices
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => onEnd(true)}>
            <ShieldX />
            Withdraw consent
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AgentDisconnectButton
        disabled={busy}
        size="icon"
        aria-label="End interview"
        title="End interview"
        onClick={() => onEnd()}
      />
    </fieldset>
  );
}
