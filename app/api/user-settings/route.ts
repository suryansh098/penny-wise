import prisma from "@/lib/prisma";
import { canReviewStatementImport } from "@/lib/statement-import-access";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export async function GET() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const settings = await prisma.userSettings.findUnique({
    where: { userId: user.id },
  });
  return Response.json(settings && { ...settings, statementImportEnabled: canReviewStatementImport(user.id) });
}
