import CurrencySetup from "./CurrencySetup";
import Logo from "@/components/Logo";
import prisma from "@/lib/prisma";
import { Separator } from "@/components/ui/separator";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

async function page() {
  const user = await currentUser();

  if (!user) {
    redirect("/sign-in");
  }

  if (await prisma.userSettings.findUnique({ where: { userId: user.id } })) redirect("/");

  return (
    <div className="container mx-auto flex max-w-2xl flex-col justify-between gap-4 items-center">
      <div>
        <h1 className="text-center text-3xl">
          Welcome, <span className="ml-2 font-bold">{user.firstName}! 👋</span>
        </h1>
        <h2 className="mt-4 text-center text-base text-muted-foreground">
          Let&apos;s get started by setting up your currency
        </h2>

      </div>
      <Separator />
      <CurrencySetup />
      <div className="mt-8">
        <Logo />
      </div>
    </div>
  );
}

export default page;
