"use client";

import {
  Dialog,
  DialogHeader,
  DialogContent,
  DialogDescription,
  DialogTrigger,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { TransactionType } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  manualTransactionSchema,
  CreateTransactionSchemaType,
} from "@/schema/transaction";
import { ReactNode, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import CategoryPicker from "./CategoryPicker";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { format, parseISO } from "date-fns";
import { CalendarIcon, Loader2 } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CreateTransaction } from "../_actions/transactions";
import { toast } from "sonner";
import { calendarDate } from "@/lib/dates";
import { invalidateFinancialQueries } from "@/lib/queries";

interface Props {
  trigger: ReactNode;
  type: TransactionType;
  currency: string;
}

function CreateTransactionDialog({ trigger, type, currency }: Props) {
  const [open, setOpen] = useState(false);
  const submitting = useRef(false);
  const form = useForm<CreateTransactionSchemaType>({
    resolver: zodResolver(manualTransactionSchema(currency)),
    defaultValues: { type, date: calendarDate(new Date()) },
  });
  const queryClient = useQueryClient();
  const toastId = `create-${type}`;

  const { mutate, isPending } = useMutation({
    mutationFn: (values: CreateTransactionSchemaType) => CreateTransaction(values, currency),
    onSuccess: (result) => {
      if (result.error) {
        form.setError("root", { message: result.error });
        toast.error(result.error, { id: toastId });
        return;
      }
      toast.success("Transaction created", { id: toastId });
      form.reset({ type, date: calendarDate(new Date()) });
      setOpen(false);
      return invalidateFinancialQueries(queryClient);
    },
    onError: () => {
      const message = "Could not save the transaction. Try again.";
      form.setError("root", { message });
      toast.error(message, { id: toastId });
    },
    onSettled: () => { submitting.current = false; },
  });

  function onSubmit(values: CreateTransactionSchemaType) {
    if (submitting.current) return;
    submitting.current = true;
    toast.loading("Creating transaction…", { id: toastId });
    mutate(values);
  }

  const transactionLabel = type === "income" ? "Income" : "Expense";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        onOpenAutoFocus={(event) => {
          if (window.matchMedia("(pointer: coarse)").matches) {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }
        }}
        className="max-w-md gap-6 p-5 sm:p-6"
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle>New {transactionLabel}</DialogTitle>
          <DialogDescription className="sr-only">
            Enter the amount, category, and date for this transaction.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form className="space-y-5" onSubmit={form.handleSubmit(onSubmit)}>
            <fieldset disabled={isPending} className="space-y-5">
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Amount <span aria-hidden="true">*</span></FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        type="number"
                        step={currency === "JPY" ? "1" : "0.01"}
                        inputMode="decimal"
                        autoComplete="off"
                        aria-required="true"
                        placeholder="0.00"
                        className="currency h-11 text-base"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
                <FormField
                  control={form.control}
                  name="categoryId"
                  render={({ field }) => (
                    <FormItem className="min-w-0">
                      <FormLabel>Category <span aria-hidden="true">*</span></FormLabel>
                      <FormControl>
                        <CategoryPicker
                          ref={field.ref}
                          type={type}
                          value={field.value}
                          onChange={field.onChange}
                          disabled={isPending}
                          aria-required="true"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="date"
                  render={({ field }) => (
                    <FormItem className="min-w-0">
                      <FormLabel>Date <span aria-hidden="true">*</span></FormLabel>
                      <Popover>
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              ref={field.ref}
                              type="button"
                              variant="outline"
                              aria-label={field.value ? `Date, ${format(parseISO(field.value), "PP")}` : "Date"}
                              className={cn(
                                "w-full justify-between px-3 text-left font-normal",
                                !field.value && "text-muted-foreground"
                              )}
                            >
                              {field.value ? format(parseISO(field.value), "PP") : "Pick a date"}
                              <CalendarIcon aria-hidden="true" className="opacity-70" />
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-auto p-0">
                          <Calendar
                            mode="single"
                            selected={field.value ? parseISO(field.value) : undefined}
                            onSelect={(value) => {
                              if (!value) return;
                              field.onChange(calendarDate(value));
                            }}
                            initialFocus
                          />
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Description <span className="font-normal text-muted-foreground">(optional)</span>
                    </FormLabel>
                    <FormControl>
                      <Input {...field} value={field.value ?? ""} className="h-11" autoComplete="off" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </fieldset>
            {form.formState.errors.root?.message && <p role="alert" className="text-sm">{form.formState.errors.root.message}</p>}
            <DialogFooter className="flex-row justify-end gap-2 border-t pt-4 sm:space-x-0">
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => form.reset({ type, date: calendarDate(new Date()) })}
                >
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={isPending} aria-busy={isPending}>
                {isPending && <Loader2 aria-hidden="true" className="animate-spin" />}
                {isPending ? `Adding ${type}…` : `Add ${transactionLabel}`}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export default CreateTransactionDialog;
