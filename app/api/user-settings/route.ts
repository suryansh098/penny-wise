import prisma from "@/lib/prisma";
import { canReviewStatementImport, statementImportsPaused } from "@/lib/statement-import-access";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export async function GET() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const settings = await prisma.userSettings.findUnique({
    where: { userId: user.id },
  });
  if (!settings) return Response.json(null);
  const statementImportEnabled = canReviewStatementImport(user.id);
  return Response.json({
    ...settings,
    statementImportEnabled,
    statementImportPaused: statementImportEnabled && await statementImportsPaused(prisma),
  });
}
