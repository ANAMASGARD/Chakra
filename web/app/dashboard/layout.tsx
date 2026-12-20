import { auth } from "@clerk/nextjs/server";
import { connection } from "next/server";
import { Suspense } from "react";
import { Dashboard } from "./dashboard";
import styles from "./dashboard.module.css";

export const metadata = { title: "Recruiter dashboard | Chakra" };

async function ProtectedDashboard({ children }: { children: React.ReactNode }) {
  await auth.protect();
  await connection();
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div data-recruiter="" className={styles.shell}>
      <Dashboard
        initial={{ today, interviews: [], candidates: [], activity: [] }}
      >
        {children}
      </Dashboard>
    </div>
  );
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
