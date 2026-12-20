import { ChakraLogo } from "@/components/chakra-logo";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const examples = [
  {
    skill: "Debugging",
    question: "How did you find the cause of the slow search requests?",
    time: "03:18",
    answer:
      "I compared traces from slow and fast requests. The slow ones ran a separate database query for every search result.",
    score: "4 of 5",
    reasoning:
      "The candidate used traces to isolate the extra queries. They didn’t explain how they verified the fix.",
  },
  {
    skill: "Testing",
    question: "How would you catch that problem if it came back?",
    time: "04:02",
    answer:
      "I’d run the same search with one result and then with fifty. The test would fail if the number of queries grew with the results.",
    score: "5 of 5",
    reasoning:
      "The candidate proposed a repeatable test with a clear failure condition that directly checks for the original bug.",
  },
  {
    skill: "Collaboration",
    question: "How did you work with the rest of the team on the fix?",
    time: "06:45",
    answer: "We talked about it that afternoon.",
    score: "Insufficient evidence",
    reasoning:
      "The answer doesn’t establish the candidate’s contribution. Ask what they shared and how it affected the team’s decision.",
  },
];

export function SampleReport() {
  return (
    <section id="scorecards" tabIndex={-1} className="scroll-mt-10">
      <ChakraLogo className="mx-auto mb-4 w-32" />
      <h2>Sample scorecard</h2>
      <p className="mt-4 text-center text-neutral-600">
        Explore a fictional interview for a backend engineer role.
      </p>
      <Tabs defaultValue={examples[0].skill} className="mt-8 items-center">
        <TabsList variant="line" className="mb-2" aria-label="Interview skills">
          {examples.map(({ skill }) => (
            <TabsTrigger
              key={skill}
              value={skill}
              className="min-h-10 cursor-pointer transition-colors sm:px-5 sm:text-base"
            >
              {skill}
            </TabsTrigger>
          ))}
        </TabsList>
        {examples.map(({ skill, question, time, answer, score, reasoning }) => (
          <TabsContent
            key={skill}
            value={skill}
            className="mt-6 grid w-full gap-8 rounded-3xl bg-[#edf1fe] p-6 text-base leading-relaxed sm:p-12 md:grid-cols-[1.25fr_1fr] md:gap-14 md:text-lg"
          >
            <div>
              <h3 className="font-semibold">{question}</h3>
              <figure className="mt-6">
                <figcaption className="mb-2 text-sm font-medium text-[var(--indigo)]">
                  Candidate at {time}
                </figcaption>
                <blockquote
                  id={skill}
                  className="scroll-mt-[40svh] rounded-sm target:bg-amber-100"
                >
                  “{answer}”
                </blockquote>
              </figure>
            </div>
            <div className="border-[#c3cbea] border-t pt-6 md:border-t-0 md:border-l md:pt-0 md:pl-12">
              <h3 className="mb-3 text-2xl font-medium">{score}</h3>
              <p>{reasoning}</p>
              <a
                className="mt-4 inline-block text-[var(--indigo)] underline underline-offset-4"
                href={`#${skill}`}
              >
                Answer at {time}
              </a>
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
