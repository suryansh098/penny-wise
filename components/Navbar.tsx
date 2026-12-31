"use client";

import { useState } from "react";
import Logo from "./Logo";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import ThemeSwitcherBtn from "./ThemeSwitcherBtn";
import { UserButton } from "@clerk/nextjs";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Menu } from "lucide-react";

const baseItems = [
  { label: "Overview", link: "/" },
  { label: "Transactions", link: "/transactions" },
  { label: "Manage", link: "/manage" },
];

function Navbar({ budgetsEnabled = false }: { budgetsEnabled?: boolean }) {
  const items = budgetsEnabled ? [...baseItems.slice(0, 2), { label: "Budgets", link: "/budgets" }, baseItems[2]] : baseItems;
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();

  return (
    <header className="border-b bg-background">
      <div className="workspace-container flex min-h-16 items-center gap-1 sm:gap-4 md:gap-8">
        <Sheet open={isOpen} onOpenChange={setIsOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="-ml-2 md:hidden" aria-label="Open navigation">
              <Menu aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <SheetContent className="w-[min(20rem,calc(100%-2rem))] p-4" side="left" aria-describedby={undefined}>
            <SheetTitle className="flex min-h-11 items-center pr-12">Menu</SheetTitle>
            <nav aria-label="Main navigation" className="mt-4 flex flex-col gap-2">
              {items.map(({ label, link }) => (
                <Link
                  key={link}
                  href={link}
                  onClick={() => setIsOpen(false)}
                  aria-current={pathname === link ? "page" : undefined}
                  className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </SheetContent>
        </Sheet>
        <Logo />
        <nav aria-label="Main navigation" className="hidden self-stretch md:flex md:gap-1">
          {items.map(({ label, link }) => (
            <Link
              key={link}
              href={link}
              aria-current={pathname === link ? "page" : undefined}
              className={cn(
                "relative flex items-center px-3 text-sm font-medium text-muted-foreground hover:text-foreground",
                pathname === link && "text-foreground after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-foreground"
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ThemeSwitcherBtn />
          <UserButton
            afterSignOutUrl="/sign-in"
            appearance={{ elements: { userButtonTrigger: "min-h-11 min-w-11 justify-center" } }}
          />
        </div>
      </div>
    </header>
  );
}

export default Navbar;
