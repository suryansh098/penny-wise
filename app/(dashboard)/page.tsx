import { Button } from "@/components/ui/button";
import prisma from "@/lib/prisma";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import CreateTransactionDialog from "./_components/CreateTransactionDialog";
import Overview from "./_components/Overview";
import History from "./_components/History";

async function page() {
  const user = await currentUser();
  if (!user) {
    redirect("/sign-in");
  }

  const userSettings = await prisma.userSettings.findUnique({
    where: {
      userId: user.id,
    },
  });

  if (!userSettings) {
    redirect("/wizard");
  }

  return (
    <div className="workspace-container space-y-8 py-8 sm:space-y-10 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="page-heading">Dashboard</h1>
        <div className="flex flex-wrap gap-2">
          <CreateTransactionDialog
            trigger={
              <Button variant="outline">
                <Plus aria-hidden="true" />
                Add Income
              </Button>
            }
            type="income"
            currency={userSettings.currency}
          />
          <CreateTransactionDialog
            trigger={
              <Button>
                <Plus aria-hidden="true" />
                Add Expense
              </Button>
            }
            type="expense"
            currency={userSettings.currency}
          />
        </div>
      </div>
      <Overview userSettings={userSettings} />
      <History userSettings={userSettings} />
    </div>
  );
}

export default page;
