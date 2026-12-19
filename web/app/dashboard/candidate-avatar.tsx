import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { Candidate } from "./workspace";

export function CandidateAvatar({ person }: { person: Candidate }) {
  return (
    <Avatar size="lg">
      {person.avatar && <AvatarImage src={person.avatar} alt="" />}
      <AvatarFallback data-role={person.interviewId}>
        {person.name
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0])
          .join("")
          .toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
