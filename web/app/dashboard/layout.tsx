import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";

async function ProtectedDashboard({ children }: { children: React.ReactNode }) {
  await auth.protect();
  return children;
}

export default function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  return (
    <Suspense fallback={null}>
      <ProtectedDashboard>{children}</ProtectedDashboard>
    </Suspense>
  );
}
