import Navbar from "@/components/Navbar";
import React, { ReactNode } from "react";
import { currentUser } from "@clerk/nextjs/server";
import { canUseBudgets, categoryCutoverReady } from "@/lib/budget-access";
import prisma from "@/lib/prisma";

async function layout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  const budgetsEnabled = Boolean(user && canUseBudgets(user.id) && await categoryCutoverReady(prisma));
  return (
    <div className="flex min-h-dvh w-full flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:p-3"
      >
        Skip to main content
      </a>
      <Navbar budgetsEnabled={budgetsEnabled} />
      <main id="main-content" tabIndex={-1} className="w-full flex-1">
        {children}
      </main>
    </div>
  );
}

export default layout;
