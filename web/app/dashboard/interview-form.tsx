import {
  ArrowLeft,
  ArrowRight,
  Check,
  FilePenLine,
  Plus,
  UserRound,
  Users,
} from "lucide-react";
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
import { CandidateForm } from "./candidate-form";
import { blankPerson, type Person, problem } from "./imports";
import styles from "./interview-form.module.css";
import { CandidatePreview, InterviewReview } from "./interview-preview";
import { parseSkills, RubricEditor } from "./rubric-editor";
import type { Interview, InterviewInput } from "./workspace";

const durations = [3, 15, 20, 30, 45, 60];

type Step = "Details" | "Rubric" | "Candidates" | "Review";

export function InterviewForm({
  interview,
  onSave,
  adding = false,
  hasPeople = false,
  busy,
}: {
  interview?: Interview;
  adding?: boolean;
  hasPeople?: boolean;
  busy: string;
  onSave: (
    input: InterviewInput,
    people: Person[],
    id: string,
  ) => Promise<void>;
}) {
  const [draftId] = useState(() => interview?.id ?? crypto.randomUUID());
  const [step, setStep] = useState<Step>(adding ? "Candidates" : "Details");
  const [mode, setMode] = useState(interview?.mode ?? "general");
  const [template, setTemplate] = useState(interview?.template ?? "");
  const [people, setPeople] = useState<Person[]>(() => [blankPerson()]);
  const [authorized, setAuthorized] = useState(false);
  const personalize = mode === "personalized" && (!hasPeople || adding);
  const steps: Step[] = adding
    ? ["Candidates", "Review"]
    : personalize
      ? ["Details", "Rubric", "Candidates", "Review"]
      : ["Details", "Rubric", "Review"];
  const [role, setRole] = useState(interview?.role ?? "");
  const [durationText, setDurationText] = useState(
    String(interview?.duration ?? 30),
  );
  const duration = Number(durationText);
  const validDuration =
    Number.isInteger(duration) && duration >= 3 && duration <= 60;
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

  async function advance(action: "next" | "draft") {
    if (busy) return;
    if (!role.trim()) {
      setError("Enter the role you’re hiring for.");
      body.current?.querySelector<HTMLInputElement>("#role")?.focus();
      return;
    }
    if (!validDuration) {
      body.current
        ?.querySelector<HTMLInputElement>("#duration")
        ?.reportValidity();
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
        return go(personalize ? "Candidates" : "Review");
      }
      if (step === "Candidates") {
        for (const [i, p] of people.entries()) {
          const issue = problem(p, people);
          if (issue) {
            setError(`Candidate ${i + 1} · ${issue}`);
            return;
          }
        }
        if (!authorized) {
          setError("Confirm permission to process these materials.");
          return;
        }
        return go("Review");
      }
    }
    try {
      setError("");
      await onSave(
        {
          mode,
          template,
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
        },
        personalize && action !== "draft" ? people : [],
        draftId,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <DialogContent className={styles.dialog}>
      <DialogHeader className={styles.header}>
        <DialogTitle className="text-2xl font-semibold tracking-tight">
          {adding
            ? "Add candidates"
            : interview
              ? "Edit interview"
              : "Create interview"}
        </DialogTitle>
        <DialogDescription>
          {adding ? role : "Set up a first-round AI voice interview."}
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
          void advance("next");
        }}
      >
        <div ref={body} tabIndex={-1} className={styles.body}>
          {step === "Details" && (
            <FieldGroup className="gap-4 sm:gap-6">
              {!interview || (interview.status === "Draft" && !hasPeople) ? (
                <div className="grid gap-2">
                  <span className="text-sm font-medium">Interview type</span>
                  <div className={styles.choices}>
                    <button
                      type="button"
                      aria-pressed={mode === "general"}
                      onClick={() => setMode("general")}
                    >
                      <Users />
                      General
                    </button>
                    <button
                      type="button"
                      aria-pressed={mode === "personalized"}
                      onClick={() => setMode("personalized")}
                    >
                      <UserRound />
                      Personalized
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {mode === "general"
                      ? "One shared test and one public link for all candidates."
                      : "Tailor questions to each résumé and share a private link."}
                  </p>
                </div>
              ) : null}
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
                    if (values.length) setDurationText(values[0]);
                  }}
                  className={styles.duration}
                >
                  {durations.map((minutes) => (
                    <ToggleGroupItem key={minutes} value={String(minutes)}>
                      {minutes} min
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <div className="flex flex-wrap items-center gap-2">
                  <FieldLabel htmlFor="duration">Custom minutes</FieldLabel>
                  <Input
                    id="duration"
                    type="number"
                    min={3}
                    max={60}
                    step={1}
                    required
                    inputMode="numeric"
                    value={durationText}
                    aria-invalid={!validDuration}
                    aria-describedby="duration-help"
                    onChange={(e) => setDurationText(e.target.value)}
                    className="w-20 rounded-xl text-center tabular-nums"
                  />
                  <small
                    id="duration-help"
                    className={
                      validDuration
                        ? "text-muted-foreground"
                        : "text-destructive"
                    }
                  >
                    3–60 whole minutes
                  </small>
                </div>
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
            <div className="grid gap-5 min-w-0 content-start">
              <label htmlFor="test-template" className={styles.label}>
                {mode === "general"
                  ? "Shared test template"
                  : "Core questions (optional)"}
                <Textarea
                  id="test-template"
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  placeholder="Paste your questions or test instructions here…"
                  maxLength={30000}
                  className="min-h-28 max-h-56 rounded-xl"
                />
              </label>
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
            </div>
          )}
          {step === "Candidates" && (
            <CandidateForm
              people={people}
              authorized={authorized}
              onAuthorize={setAuthorized}
              onChange={(next) => {
                setPeople(next);
                setAuthorized(false);
                setError("");
              }}
            />
          )}
          {step === "Review" && (
            <div className="min-w-0 grid gap-3 content-start">
              <div className="text-primary text-sm font-semibold">
                {mode === "general"
                  ? "General · Shared link"
                  : "Personalized · Individual links"}
              </div>
              {personalize && (
                <button
                  className="text-left text-sm rounded-xl bg-muted p-3 cursor-pointer wrap-anywhere"
                  type="button"
                  onClick={() => go("Candidates")}
                >
                  {people.length === 1
                    ? `${people[0].name} · ${people[0].email}`
                    : `${people.length} candidates`}{" "}
                  · Edit
                </button>
              )}
              {template && (
                <details className="text-sm whitespace-pre-wrap wrap-anywhere">
                  <summary className="cursor-pointer font-medium">
                    Test template
                  </summary>
                  {template}
                </details>
              )}
              <InterviewReview
                role={role.trim()}
                duration={duration}
                context={context.trim()}
                skills={skills}
                paused={interview?.status === "Paused"}
                onEdit={adding ? undefined : go}
              />
            </div>
          )}
          {step !== "Candidates" && (
            <CandidatePreview
              role={role.trim()}
              duration={validDuration ? duration : null}
            />
          )}
        </div>
        <div>
          {error && step !== "Details" && step !== "Rubric" && (
            <p
              role="alert"
              className="text-sm px-6 text-destructive pb-2 wrap-anywhere"
            >
              {error}
            </p>
          )}
          <DialogFooter className={styles.footer}>
            {step === steps[0] ? (
              <DialogClose render={<Button type="button" variant="ghost" />}>
                Cancel
              </DialogClose>
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => go(steps[steps.indexOf(step) - 1])}
                disabled={!!busy}
              >
                <ArrowLeft />
                Back
              </Button>
            )}
            {canDraft &&
              (!personalize || step === "Details" || step === "Rubric") && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-full bg-card px-4"
                  disabled={!!busy}
                  onClick={() => advance("draft")}
                >
                  <FilePenLine />
                  Save draft
                </Button>
              )}
            <ShineButton type="submit" disabled={!!busy}>
              {busy ||
                (step !== "Review" ? (
                  <>
                    {steps[steps.indexOf(step) + 1] === "Review"
                      ? "Review interview"
                      : "Continue"}
                    <ArrowRight />
                  </>
                ) : adding ? (
                  "Add candidates"
                ) : !interview ? (
                  <>
                    <Plus />
                    Create interview
                  </>
                ) : canDraft ? (
                  "Activate interview"
                ) : (
                  "Save changes"
                ))}
            </ShineButton>
          </DialogFooter>
        </div>
      </form>
    </DialogContent>
  );
}
