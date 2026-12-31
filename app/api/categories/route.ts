import prisma from "@/lib/prisma";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { z } from "zod";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { searchParams } = new URL(request.url);
  const paramType = searchParams.get("type");

  const validator = z.enum(["expense", "income"]).nullable();
  const queryParams = validator.safeParse(paramType);
  if (!queryParams.success) {
    return Response.json({ error: "Invalid category type." }, { status: 400 });
  }

  const type = queryParams.data;
  const includeArchived = searchParams.get("includeArchived");
  if (includeArchived !== null && includeArchived !== "1") {
    return Response.json({ error: "Invalid category scope." }, { status: 400 });
  }
  const categories = await prisma.category.findMany({
    where: {
      userId: user.id,
      ...(includeArchived === null && { archivedAt: null }),
      ...(type && { type }),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });

  return Response.json(categories);
}
