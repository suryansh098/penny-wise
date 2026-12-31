"use server";

import prisma from "@/lib/prisma";
import { UpdateUserCurrencySchema } from "@/schema/userSettings";
import { currentUser } from "@clerk/nextjs/server";
import type { UserSettings } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

export async function UpdateUserCurrency(currency: string) {
  const parsed = UpdateUserCurrencySchema.safeParse({ currency });
  if (!parsed.success) return { error: "Choose a supported currency." };

  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const [settings] = await prisma.$queryRaw<UserSettings[]>`
    INSERT INTO "UserSettings" ("userId", "currency") VALUES (${user.id}, ${parsed.data.currency})
    ON CONFLICT ("userId") DO UPDATE SET "currency" = EXCLUDED."currency"
    WHERE NOT "UserSettings"."currencyLocked" OR "UserSettings"."currency" = EXCLUDED."currency"
    RETURNING "userId", "currency", "currencyLocked"
  `;

  if (!settings) return { error: "Currency is locked after your first transaction or budget limit." };

  revalidatePath("/");
  return { settings };
}
