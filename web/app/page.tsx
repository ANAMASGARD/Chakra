import { AuthHeader } from "@/components/auth-header";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <AuthHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Hire with evidence-backed voice interviews
        </h1>
        <p className="mt-4 max-w-2xl text-muted-foreground text-lg">
          Chakra runs structured first-round screens at scale. Recruiters set
          the role and rubric; candidates join from a link; you review
          transcripts and scores with cited quotes.
        </p>
        <p className="mt-8 text-muted-foreground text-sm">
          Sign in or create an account using the controls above to manage
          interviews.
        </p>
      </main>
    </div>
  );
}
