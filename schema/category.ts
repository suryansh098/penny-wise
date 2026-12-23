import { z } from "zod";

export const CreateCategorySchema = z.object({
  name: z.string().trim().min(3, "Enter at least 3 characters.").max(20),
  icon: z.string().trim().min(1, "Choose an icon.").max(20),
  type: z.enum(["income", "expense"]),
});

export type CreateCategorySchemaType = z.infer<typeof CreateCategorySchema>;

export const DeleteCategorySchema = z.object({
  name: z.string().min(3).max(20),
  type: z.enum(["income", "expense"]),
});

export type DeleteCategorySchemaType = z.infer<typeof DeleteCategorySchema>;
