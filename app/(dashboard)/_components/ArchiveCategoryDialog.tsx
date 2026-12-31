"use client";

import type { Category } from "@prisma/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { ArchiveCategory } from "../_actions/categories";
import { invalidateFinancialQueries } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export default function ArchiveCategoryDialog({ trigger, category }: { trigger: ReactNode; category: Category }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const archive = useMutation({
    mutationFn: () => ArchiveCategory(category.id),
    onSuccess: async (result) => {
      if (result.error) return;
      setOpen(false);
      toast.success("Category archived");
      await Promise.all([client.invalidateQueries({ queryKey: ["categories"] }), invalidateFinancialQueries(client)]);
    },
  });
  const error = archive.data?.error || (archive.isError ? "Could not archive the category. Try again." : "");

  return (
    <AlertDialog open={open} onOpenChange={(next) => {
      if (archive.isPending) return;
      if (next) archive.reset();
      setOpen(next);
    }}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive {category.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Existing transactions and limits will remain in your history. You can create a new category with this name.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={archive.isPending}>Cancel</AlertDialogCancel>
          <Button onClick={() => archive.mutate()} disabled={archive.isPending} aria-busy={archive.isPending}>
            {archive.isPending ? "Archiving…" : "Archive Category"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
