"use server";

import prisma from "@/lib/prisma";
import { lockUserSettings } from "@/lib/transaction-writes";
import { categoryCutoverReady } from "@/lib/budget-access";
import {
  CreateCategorySchema,
  type CreateCategorySchemaType,
  ArchiveCategorySchema,
} from "@/schema/category";
import { Prisma } from "@prisma/client";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export async function CreateCategory(form: CreateCategorySchemaType) {
  const parsedBody = CreateCategorySchema.safeParse(form);
  if (!parsedBody.success) {
    throw new Error(parsedBody.error.message);
  }

  const user = await currentUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { name, type, icon } = parsedBody.data;

  try {
    return await prisma.$transaction(async (tx) => {
      const settings = await lockUserSettings(tx, user.id);
      if (!settings) return { error: "Finish setting up your currency first." };
      const category = await tx.category.create({ data: { userId: user.id, name, icon, type } });
      return { category };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A category with this name already exists." };
    }
    throw error;
  }
}

export async function ArchiveCategory(id: string) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  if (!ArchiveCategorySchema.safeParse(id).success) return { error: "Category not found." };
  return prisma.$transaction(async (tx) => {
    await lockUserSettings(tx, user.id);
    if (!await categoryCutoverReady(tx)) return { error: "Archiving is temporarily unavailable." };
    const where = { id, userId: user.id };
    const category = await tx.category.findUnique({ where, select: { archivedAt: true } });
    if (!category) return { error: "Category not found." };
    if (!category.archivedAt) await tx.category.update({ where, data: { archivedAt: new Date() } });
    return { success: true };
  });
}
