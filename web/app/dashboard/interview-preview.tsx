import { Check, Clock3, Eye, Pencil, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import styles from "./interview-form.module.css";
import type { Interview } from "./workspace";

function VoiceWave() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 112"
      className={styles.wave}
      fill="none"
    >
      <defs>
        <linearGradient id="voice-spectrum">
          <stop stopColor="var(--chart-1)" stopOpacity="0" />
          <stop offset=".26" stopColor="#328bff" />
          <stop offset=".5" stopColor="#6952f9" />
          <stop offset=".75" stopColor="#db78ef" />
          <stop offset=".9" stopColor="var(--chart-4)" />
          <stop offset="1" stopColor="var(--chart-4)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke="url(#voice-spectrum)" strokeWidth="1.2" strokeOpacity=".68">
        {Array.from({ length: 32 }, (_, i) => (
          <path
            key={i.toString()}
            d={`M0 56 C60 56 72 ${18 + i * 3} ${108 + i} ${47 + i}
            S${151 + i} ${139 - i * 5} ${190 + i} ${66 - i}
            S${246 + i * 0.5} ${22 + i * 3} 285 ${51 + i * 0.6}
            S330 56 360 56`}
          />
        ))}
      </g>
    </svg>
  );
}

export function CandidatePreview({
  role,
  duration,
}: {
  role: Interview["role"];
  duration: number | null;
}) {
  return (
    <aside className={styles.preview} aria-label="Candidate preview">
      <div className="flex w-full items-center justify-between gap-2 text-xs font-medium">
        <span className="flex items-center gap-1.5">
          <Eye size={15} />
          Candidate preview
        </span>
        <span className="flex items-center gap-1.5">
          <Clock3 size={14} />
          {duration ? `${duration} min` : "Set duration"}
        </span>
      </div>
      <VoiceWave />
      <h3>{role || "Your role title"}</h3>
      <p className="mt-2 max-w-64 text-balance">
        Hi, I’m Chakra, your AI interviewer.{" "}
        {duration
          ? `We’ll spend ${duration} minutes talking about your experience.`
          : "Choose a duration to preview this interview."}
      </p>
      <p className={styles.consent}>
        <ShieldCheck size={16} className="shrink-0" />
        Choose transcription alone or add audio and screen recording with
        consent.
      </p>
    </aside>
  );
}

export function InterviewReview({
  role,
  duration,
  context,
  skills,
  paused,
  onEdit,
}: {
  role: string;
  duration: number;
  context: string;
  skills: string[];
  paused: boolean;
  onEdit?: (step: "Details" | "Rubric") => void;
}) {
  return (
    <div className={styles.review}>
      <div className="flex items-center justify-between">
        <h3>Interview details</h3>
        {onEdit && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Edit details"
            onClick={() => onEdit("Details")}
          >
            <Pencil />
            Edit
          </Button>
        )}
      </div>
      <p className="text-lg font-semibold tracking-tight">{role}</p>
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Clock3 size={15} />
        {duration} min · AI voice interview
      </p>
      {context && <p className="mt-2 whitespace-pre-wrap">{context}</p>}
      <div className="mt-4 flex items-center justify-between border-t pt-4">
        <h3>Evaluation rubric</h3>
        {onEdit && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Edit rubric"
            onClick={() => onEdit("Rubric")}
          >
            <Pencil />
            Edit
          </Button>
        )}
      </div>
      <ul className="grid gap-2">
        {skills.map((skill) => (
          <li key={skill} className="flex items-start gap-2">
            <Check className="mt-0.5 shrink-0 text-primary" size={16} />
            {skill}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted-foreground">
        {paused
          ? "This interview will stay paused."
          : "You choose when to share the link."}
      </p>
    </div>
  );
}
