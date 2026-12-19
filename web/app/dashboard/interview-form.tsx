import { useState } from "react";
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import styles from "./dashboard.module.css";
import type { Interview, InterviewInput } from "./workspace";

export function InterviewForm({
  interview,
  onSave,
}: {
  interview?: Interview;
  onSave: (input: InterviewInput) => void;
}) {
  const [duration, setDuration] = useState(interview?.duration ?? 30);
  const [errors, setErrors] = useState<{ role?: string; rubric?: string }>({});

  function save(form: HTMLFormElement, draft = false) {
    const data = new FormData(form);
    const role = String(data.get("role")).trim();
    const rubric = String(data.get("rubric")).trim();
    if (!role || (!draft && !rubric)) {
      setErrors({
        role: role ? undefined : "Enter the role you’re hiring for.",
        rubric:
          rubric || draft ? undefined : "Add at least one skill to evaluate.",
      });
      form.querySelector<HTMLElement>(!role ? "#role" : "#rubric")?.focus();
      return;
    }
    onSave({
      role,
      duration,
      rubric,
      status: draft
        ? "Draft"
        : interview?.status === "Paused"
          ? "Paused"
          : "Active",
    });
  }

  const canDraft = !interview || interview.status === "Draft";
  return (
    <DialogContent
      className={cn(styles.panel, "max-h-[90dvh] overflow-y-auto sm:max-w-lg")}
    >
      <DialogHeader>
        <DialogTitle>
          {interview ? "Edit interview" : "Create interview"}
        </DialogTitle>
        <DialogDescription>
          Set up a first-round AI voice interview. Changes stay in this preview
          until you reload.
        </DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(event.currentTarget);
        }}
        className="flex flex-col gap-6"
      >
        <FieldGroup>
          <Field data-invalid={!!errors.role}>
            <FieldLabel htmlFor="role">Role title</FieldLabel>
            <Input
              id="role"
              name="role"
              defaultValue={interview?.role}
              onChange={() => {
                if (errors.role) setErrors({ rubric: errors.rubric });
              }}
              placeholder="e.g. Frontend Engineer"
              maxLength={80}
              aria-invalid={!!errors.role}
              aria-describedby={errors.role ? "role-error" : undefined}
            />
            <FieldError id="role-error">{errors.role}</FieldError>
          </Field>
          <Field>
            <FieldLabel id="duration-label">Duration</FieldLabel>
            <ToggleGroup
              variant="outline"
              aria-labelledby="duration-label"
              value={[String(duration)]}
              onValueChange={(values) => {
                if (values.length) setDuration(Number(values[0]));
              }}
              className="flex-wrap"
            >
              {[15, 20, 30, 45, 60].map((minutes) => (
                <ToggleGroupItem key={minutes} value={String(minutes)}>
                  {minutes} min
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
          <Field data-invalid={!!errors.rubric}>
            <FieldLabel htmlFor="rubric">Evaluation rubric</FieldLabel>
            <Textarea
              id="rubric"
              name="rubric"
              defaultValue={interview?.rubric}
              onChange={() => {
                if (errors.rubric) setErrors({ role: errors.role });
              }}
              placeholder={
                "React fundamentals\nAccessibility\nPerformance debugging"
              }
              rows={4}
              className="min-h-28 max-h-52"
              aria-invalid={!!errors.rubric}
              aria-describedby={
                errors.rubric ? "rubric-note rubric-error" : "rubric-note"
              }
            />
            <FieldDescription id="rubric-note">
              Enter one skill or criterion per line. Each candidate gets the
              same rubric.
            </FieldDescription>
            <FieldError id="rubric-error">{errors.rubric}</FieldError>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" type="button" />}>
            Cancel
          </DialogClose>
          {canDraft && (
            <Button
              type="button"
              variant="outline"
              onClick={(event) => {
                const form = event.currentTarget.closest("form");
                if (form) save(form, true);
              }}
            >
              Save draft
            </Button>
          )}
          <ShineButton type="submit">
            {!interview
              ? "Create interview"
              : canDraft
                ? "Activate interview"
                : "Save changes"}
          </ShineButton>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
