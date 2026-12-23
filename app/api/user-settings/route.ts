import prisma from "@/lib/prisma";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export async function GET() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  return Response.json(await prisma.userSettings.findUnique({
    where: { userId: user.id },
  }));
}
