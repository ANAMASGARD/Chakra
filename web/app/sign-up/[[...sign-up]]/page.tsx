import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";
import { DASHBOARD_PATH } from "@/lib/routes";

export default function SignUpPage() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Suspense>
        <SignUp
          forceRedirectUrl={DASHBOARD_PATH}
          fallbackRedirectUrl={DASHBOARD_PATH}
          signInFallbackRedirectUrl={DASHBOARD_PATH}
        />
      </Suspense>
    </div>
  );
}
