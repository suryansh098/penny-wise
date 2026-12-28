import React, { ReactNode } from "react";

function layout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh w-full flex-col items-center justify-center px-4 py-6 sm:py-10">
      {children}
    </main>
  );
}

export default layout;
