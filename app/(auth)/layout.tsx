import Logo from "@/components/Logo";
import React, { ReactNode } from "react";

function layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-6 sm:gap-10 sm:py-10">
      <Logo />
      <main className="flex w-full min-w-0 justify-center">{children}</main>
    </div>
  );
}

export default layout;
