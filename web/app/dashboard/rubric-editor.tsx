import { Plus, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function parseSkills(value: string) {
  const unique = new Map<string, string>();
  for (const line of value.split("\n")) {
    const skill = line.trim();
    const key = skill.toLowerCase();
    if (skill && !unique.has(key)) unique.set(key, skill);
  }
  return [...unique.values()];
}

function suggestionsFor(role: string) {
  if (/front[ -]?end|react/i.test(role))
    return ["React fundamentals", "Accessibility", "Performance debugging"];
  if (/back[ -]?end|platform/i.test(role))
    return ["API design", "Database performance", "Reliability"];
  if (/design/i.test(role))
    return ["User research", "Design decisions", "Prototyping"];
  if (/data/i.test(role))
    return ["SQL", "Data quality", "Communicating insights"];
  return ["Problem solving", "Communication", "Collaboration"];
}

export function RubricEditor({
  role,
  skills,
  value,
  onValueChange,
  error,
  onChange,
}: {
  role: string;
  skills: string[];
  value: string;
  onValueChange: (value: string) => void;
  error: string;
  onChange: (skills: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const suggestions = suggestionsFor(role).filter(
    (suggestion) =>
      !skills.some((skill) => skill.toLowerCase() === suggestion.toLowerCase()),
  );
  function add(text: string) {
    onChange(parseSkills([...skills, text].join("\n")));
    onValueChange("");
    input.current?.focus();
  }
  return (
    <section className="min-w-0">
      <FieldLabel htmlFor="skill" className="text-base font-semibold">
        Evaluation rubric
      </FieldLabel>
      <p className="mt-1 mb-4 text-muted-foreground" id="rubric-note">
        Add one criterion per line. Describe what a good answer should
        demonstrate, such as “SQL indexing — justify column order and test the
        query plan.”
      </p>
      <div className="flex gap-2">
        <Input
          ref={input}
          id="skill"
          name="skill"
          className="h-11 rounded-xl px-3.5"
          placeholder="Enter a skill or criterion"
          aria-invalid={!!error && !value.trim()}
          aria-describedby={
            error && !value.trim() ? "rubric-note skill-error" : "rubric-note"
          }
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.nativeEvent.isComposing &&
              value.trim()
            ) {
              e.preventDefault();
              add(value);
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (text.includes("\n") && !value) {
              e.preventDefault();
              add(text);
            }
          }}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={!value.trim()}
          className="h-11 rounded-xl px-4"
          onClick={() => add(value)}
        >
          <Plus />
          Add
        </Button>
      </div>
      {!value.trim() && (
        <FieldError id="skill-error" className="mt-2">
          {error}
        </FieldError>
      )}
      <ul aria-label="Selected skills" className="mt-3 divide-y">
        {skills.map((skill, index) => (
          <li key={skill} className="flex min-h-11 items-center gap-3 py-1">
            <span
              aria-hidden
              className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs text-muted-foreground"
            >
              {index + 1}
            </span>
            <span className="flex-1 wrap-anywhere">{skill}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Remove ${skill}`}
              onClick={() => {
                onChange(skills.filter((item) => item !== skill));
                input.current?.focus();
              }}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      {suggestions.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-medium">Suggested skills</h3>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((skill) => (
              <Button
                type="button"
                className="rounded-full bg-card"
                variant="outline"
                key={skill}
                onClick={() => {
                  onChange([...skills, skill]);
                  input.current?.focus();
                }}
              >
                <Plus className="text-primary" />
                {skill}
              </Button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
