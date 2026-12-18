import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { DASHBOARD_PATH } from "@/lib/routes";

function AuthControls() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton
          mode="redirect"
          forceRedirectUrl={DASHBOARD_PATH}
          fallbackRedirectUrl={DASHBOARD_PATH}
        >
          <Button variant="ghost" size="sm">
            Sign in
          </Button>
        </SignInButton>
        <SignUpButton
          mode="redirect"
          forceRedirectUrl={DASHBOARD_PATH}
          fallbackRedirectUrl={DASHBOARD_PATH}
          signInFallbackRedirectUrl={DASHBOARD_PATH}
        >
          <Button size="sm">Sign up</Button>
        </SignUpButton>
      </Show>
      <Show when="signed-in">
        <UserButton
          appearance={{
            elements: {
              avatarBox: "size-8",
            },
          }}
        />
      </Show>
    </>
  );
}

export function AuthHeader() {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight">
            Chakra
          </span>
          <span className="hidden text-muted-foreground text-xs sm:inline">
            AI voice interviews
          </span>
        </div>
        <nav className="flex shrink-0 items-center gap-2" aria-label="Account">
          <Suspense
            fallback={
              <div className="h-8 w-24 animate-pulse rounded-md bg-muted" />
            }
          >
            <AuthControls />
          </Suspense>
        </nav>
      </div>
    </header>
  );
}
