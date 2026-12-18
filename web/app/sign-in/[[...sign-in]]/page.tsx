import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import { DASHBOARD_PATH } from "@/lib/routes";

export default function SignInPage() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Suspense>
        <SignIn
          forceRedirectUrl={DASHBOARD_PATH}
          fallbackRedirectUrl={DASHBOARD_PATH}
        />
      </Suspense>
    </div>
  );
}
