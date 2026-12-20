import { ArrowLeft, ArrowRight, Check, FilePenLine, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import styles from "./interview-form.module.css";
import { CandidatePreview, InterviewReview } from "./interview-preview";
import { parseSkills, RubricEditor } from "./rubric-editor";
import type { Interview, InterviewInput } from "./workspace";

const steps = ["Details", "Rubric", "Review"] as const;
type Step = (typeof steps)[number];

export function InterviewForm({
  interview,
  onSave,
}: {
  interview?: Interview;
  onSave: (input: InterviewInput) => void;
}) {
  const [step, setStep] = useState<Step>("Details");
  const [role, setRole] = useState(interview?.role ?? "");
  const [duration, setDuration] = useState(interview?.duration ?? 30);
  const [context, setContext] = useState(interview?.context ?? "");
  const [skills, setSkills] = useState(() =>
    parseSkills(interview?.rubric ?? ""),
  );
  const [error, setError] = useState("");
  const [pendingSkill, setPendingSkill] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const canDraft = !interview || interview.status === "Draft";

  function go(to: Step) {
    setError("");
    setStep(to);
    body.current?.focus();
    body.current?.scrollTo(0, 0);
  }

  function advance(action: "next" | "draft") {
    if (!role.trim()) {
      setError("Enter the role you’re hiring for.");
      body.current?.querySelector<HTMLInputElement>("#role")?.focus();
      return;
    }
    // Include a skill the recruiter typed without pressing Add.
    const criteria = pendingSkill
      ? parseSkills([...skills, pendingSkill].join("\n"))
      : skills;
    if (action === "next") {
      if (step === "Details") return go("Rubric");
      if (!criteria.length) {
        setError("Add at least one skill to evaluate.");
        body.current?.querySelector<HTMLInputElement>("#skill")?.focus();
        return;
      }
      if (step === "Rubric") {
        setSkills(criteria);
        setPendingSkill("");
        return go("Review");
      }
    }
    onSave({
      role: role.trim(),
      duration,
      context: context.trim(),
      rubric: criteria.join("\n"),
      status:
        action === "draft"
          ? "Draft"
          : interview?.status === "Paused"
            ? "Paused"
            : "Active",
    });
  }

  return (
    <DialogContent className={styles.dialog}>
      <DialogHeader className={styles.header}>
        <DialogTitle className="text-2xl font-semibold tracking-tight">
          {interview ? "Edit interview" : "Create interview"}
        </DialogTitle>
        <DialogDescription>
          AI voice interview · Changes reset on reload
        </DialogDescription>
        <ol className={styles.steps} aria-label="Interview setup">
          {steps.map((label, index) => {
            const complete = index < steps.indexOf(step);
            const content = (
              <>
                <span aria-hidden>
                  {complete ? <Check size={15} /> : index + 1}
                </span>
                {label}
              </>
            );
            return (
              <li
                key={label}
                aria-current={step === label ? "step" : undefined}
              >
                {complete ? (
                  <button type="button" onClick={() => go(label)}>
                    {content}
                  </button>
                ) : (
                  <div>{content}</div>
                )}
              </li>
            );
          })}
        </ol>
        <output className="sr-only">
          Step {steps.indexOf(step) + 1} of {steps.length}, {step}
        </output>
      </DialogHeader>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          advance("next");
        }}
      >
        <div ref={body} tabIndex={-1} className={styles.body}>
          {step === "Details" && (
            <FieldGroup className="gap-4 sm:gap-6">
              <Field data-invalid={!!error}>
                <FieldLabel htmlFor="role">Role title</FieldLabel>
                <Input
                  id="role"
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value);
                    setError("");
                  }}
                  placeholder="e.g. Frontend Engineer"
                  maxLength={80}
                  aria-invalid={!!error}
                  aria-describedby={error ? "role-error" : undefined}
                  className="h-11 rounded-xl px-3.5"
                />
                <FieldError id="role-error">{error}</FieldError>
              </Field>
              <Field>
                <FieldLabel id="duration-label">Interview duration</FieldLabel>
                <ToggleGroup
                  variant="outline"
                  aria-labelledby="duration-label"
                  value={[String(duration)]}
                  onValueChange={(values) => {
                    if (values.length) setDuration(Number(values[0]));
                  }}
                  className={styles.duration}
                >
                  {[15, 20, 30, 45, 60].map((minutes) => (
                    <ToggleGroupItem key={minutes} value={String(minutes)}>
                      {minutes} min
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <Field>
                <FieldLabel htmlFor="context">
                  Role context{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </FieldLabel>
                <Textarea
                  id="context"
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  maxLength={2000}
                  placeholder="Describe the team, key responsibilities, or projects you’d like Chakra to ask about."
                  className="min-h-20 sm:min-h-28 max-h-48 rounded-xl px-3.5 py-3"
                />
              </Field>
            </FieldGroup>
          )}
          {step === "Rubric" && (
            <RubricEditor
              role={role}
              skills={skills}
              value={pendingSkill}
              onValueChange={setPendingSkill}
              error={error}
              onChange={(next) => {
                setSkills(next);
                setError("");
              }}
            />
          )}
          {step === "Review" && (
            <InterviewReview
              role={role.trim()}
              duration={duration}
              context={context.trim()}
              skills={skills}
              paused={interview?.status === "Paused"}
              onEdit={go}
            />
          )}
          <CandidatePreview role={role.trim()} duration={duration} />
        </div>
        <DialogFooter className={styles.footer}>
          {step === "Details" ? (
            <DialogClose render={<Button type="button" variant="ghost" />}>
              Cancel
            </DialogClose>
          ) : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => go(step === "Review" ? "Rubric" : "Details")}
            >
              <ArrowLeft />
              Back
            </Button>
          )}
          {canDraft && (
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-full bg-card px-4"
              onClick={() => advance("draft")}
            >
              <FilePenLine />
              Save draft
            </Button>
          )}
          <ShineButton type="submit">
            {step !== "Review" ? (
              <>
                {step === "Details" ? "Continue" : "Review interview"}
                <ArrowRight />
              </>
            ) : !interview ? (
              <>
                <Plus />
                Create interview
              </>
            ) : canDraft ? (
              "Activate interview"
            ) : (
              "Save changes"
            )}
          </ShineButton>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
