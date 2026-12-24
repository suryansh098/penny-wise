"use client";

import { useAuth } from "@clerk/nextjs";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "next-themes";
import React, { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

function AccountQueries({ children }: { children: ReactNode }) {
  const [queryClient] = React.useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  );
}

export default function RootProviders({ children }: { children: ReactNode }) {
  const { isLoaded, userId } = useAuth();

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
      <AccountQueries key={isLoaded ? userId ?? "signed-out" : "loading"}>
        {children}
        <Toaster richColors position="bottom-right" />
      </AccountQueries>
    </ThemeProvider>
  );
}
