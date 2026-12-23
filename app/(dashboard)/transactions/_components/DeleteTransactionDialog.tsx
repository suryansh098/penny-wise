"use client";

import type { GetTransactionHistoryResponseType } from "@/app/api/transactions-history/route";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { invalidateFinancialQueries } from "@/lib/queries";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DeleteTransaction } from "../../_actions/transactions";

interface Props {
  open: boolean;
  setOpen: (open: boolean) => void;
  transaction: GetTransactionHistoryResponseType[number];
  onCloseAutoFocus: (event: Event) => void;
}

export default function DeleteTransactionDialog({ open, setOpen, transaction, onCloseAutoFocus }: Props) {
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: DeleteTransaction,
    onSuccess: (result) => {
      if (result.error) {
        toast.error(result.error, { id: transaction.id });
      } else {
        toast.success("Transaction deleted", { id: transaction.id });
      }
      setOpen(false);
      return invalidateFinancialQueries(queryClient);
    },
    onError: () => toast.error("Could not delete the transaction. Try again.", { id: transaction.id }),
  });
  const date = new Date(transaction.date).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });

  return (
    <AlertDialog open={open} onOpenChange={(next) => {
      if (!deleteMutation.isPending) setOpen(next);
    }}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete transaction?</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            Delete {transaction.formattedAmount} in {transaction.category} on {date}? This permanently removes it from your history.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
          <Button disabled={deleteMutation.isPending} onClick={() => {
            toast.loading("Deleting transaction…", { id: transaction.id });
            deleteMutation.mutate(transaction.id);
          }}>
            {deleteMutation.isPending ? "Deleting…" : "Delete transaction"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
