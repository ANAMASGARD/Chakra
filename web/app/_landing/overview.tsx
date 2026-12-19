import { Plus } from "lucide-react";
import styles from "./landing.module.css";
import { SampleReport } from "./sample-report";

const questions = [
  {
    title: "Who decides whether a candidate moves forward?",
    answer:
      "Your hiring team makes the decision. Chakra organizes the answers and shows which quotes support each score.",
  },
  {
    title: "Does everyone get the same questions?",
    answer:
      "The role and rubric stay the same. Chakra asks one question at a time and follows up when a specific example would clarify an answer.",
  },
  {
    title: "What happens if an answer is incomplete?",
    answer:
      "Chakra can ask for more detail. If the interview ends without enough evidence for a skill, the report marks it as insufficient evidence.",
  },
];

export function Overview() {
  return (
    <div
      className={`${styles.overview} mx-auto max-w-6xl space-y-24 px-6 py-28 text-base leading-relaxed sm:space-y-32 sm:py-36 sm:text-lg`}
    >
      <section id="how-it-works" tabIndex={-1} className="scroll-mt-10">
        <h2 className="mb-10">How it works</h2>
        <div className="grid gap-10 md:grid-cols-2 md:gap-20">
          <div className="border-t pt-6">
            <h3 className="mb-3 text-2xl font-medium">For recruiters</h3>
            <p>
              Set the role, duration and scoring rubric. Share an interview link
              with each candidate. When you review the results, follow each
              score back to the candidate’s own words.
            </p>
          </div>
          <div
            id="candidates"
            tabIndex={-1}
            className="scroll-mt-10 border-t pt-6"
          >
            <h3 className="mb-3 text-2xl font-medium">For candidates</h3>
            <p>
              Open your invitation link to meet Chakra, your AI interviewer.
              Review what will be recorded before you give consent. Answer
              aloud, one question at a time, and expect follow-ups about your
              work.
            </p>
          </div>
        </div>
      </section>
      <SampleReport />
      <section
        id="faq"
        tabIndex={-1}
        className="mx-auto max-w-3xl scroll-mt-10"
      >
        <h2 className="mb-10">Frequently asked questions</h2>
        {questions.map(({ title, answer }) => (
          <details key={title} className="group border-t last:border-b">
            <summary className="flex cursor-pointer items-center justify-between gap-4 py-5 font-medium">
              {title}
              <Plus
                aria-hidden="true"
                className="size-5 shrink-0 group-open:rotate-45"
              />
            </summary>
            <p className="pr-8 pb-6 text-neutral-600">{answer}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
