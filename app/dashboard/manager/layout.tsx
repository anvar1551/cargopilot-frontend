"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { dashboardPathForUser, hasActiveSession, getUser } from "@/lib/auth";
import { postLoginDestination } from "@/lib/acceptance-corrections";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();

  useEffect(() => {
    const active = hasActiveSession();
    const user = getUser();

    if (!active || !user) {
      router.replace("/login");
      return;
    }

    // Ensure user stays in correct role dashboard
    const expectedPath = dashboardPathForUser(user);
    const requested=window.location.pathname+window.location.search+window.location.hash;
    if (window.location.pathname !== '/dashboard/manager' && postLoginDestination(user, requested, expectedPath) !== requested) {
      router.replace(expectedPath);
    }
  }, [router]);

  return <div className="min-h-screen bg-muted">{children}</div>;
}
