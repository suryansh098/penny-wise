"use client";

import { invalidateFinancialQueries } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TransactionType } from "@/lib/types";
import { CreateCategorySchema, CreateCategorySchemaType } from "@/schema/category";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleOff, Loader2, PlusSquare } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { CreateCategory } from "../_actions/categories";
import type { Category } from "@prisma/client";
import { toast } from "sonner";

const EmojiPicker = dynamic(() => import("./EmojiPicker"), {
  ssr: false,
  loading: () => <p role="status" className="p-3 text-sm">Loading icons…</p>,
});

interface Props {
  type: TransactionType;
  onSuccessCallback?: (category: Category) => void;
  trigger?: ReactNode;
}

export default function CreateCategoryDialog({ type, onSuccessCallback, trigger }: Props) {
  const [open, setOpen] = useState(false);
  const [iconOpen, setIconOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(CreateCategorySchema),
    defaultValues: { name: "", icon: "", type },
  });
  const queryClient = useQueryClient();
  const toastId = `create-${type}-category`;
  const { mutate, isPending } = useMutation({
    mutationFn: CreateCategory,
    onSuccess: (result) => {
      if (!result.category) {
        form.setError("name", { message: result.error });
        toast.dismiss(toastId);
        return;
      }
      form.reset();
      setIconOpen(false);
      setOpen(false);
      toast.success(`Category ${result.category.name} created`, { id: toastId });
      onSuccessCallback?.(result.category);
      return Promise.all([queryClient.invalidateQueries({ queryKey: ["categories"] }), invalidateFinancialQueries(queryClient)]);
    },
    onError: () => toast.error("Could not create the category. Try again.", { id: toastId }),
  });

  function onSubmit(values: CreateCategorySchemaType) {
    if (isPending) return;
    toast.loading("Creating category…", { id: toastId });
    mutate(values);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="ghost" className="flex justify-start rounded-none border-b px-3 text-muted-foreground">
            <PlusSquare aria-hidden="true" />
            Create new
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create {type} category</DialogTitle>
          <DialogDescription>Categories group your transactions.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={(event) => {
            event.stopPropagation();
            void form.handleSubmit(onSubmit)(event);
          }} className="space-y-5">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl><Input placeholder="Category" {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="icon" render={({ field }) => (
              <FormItem>
                <FormLabel>Icon</FormLabel>
                <Popover open={iconOpen} onOpenChange={setIconOpen}>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button ref={field.ref} type="button" variant="outline" className="h-20 w-full flex-col">
                        {field.value ? <span className="text-3xl">{field.value}</span> : <CircleOff aria-hidden="true" />}
                        {field.value ? "Change icon" : "Choose an icon"}
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto max-w-[calc(100vw-1rem)] p-0">
                    {iconOpen && <EmojiPicker onSelect={(icon) => {
                      field.onChange(icon);
                      setIconOpen(false);
                    }} />}
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )} />
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="secondary" disabled={isPending} onClick={() => form.reset()}>Cancel</Button></DialogClose>
              <Button type="submit" disabled={isPending} aria-busy={isPending}>
                {isPending && <Loader2 aria-hidden="true" className="animate-spin" />}
                {isPending ? "Creating…" : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
