"use client";

import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { TransactionType } from "@/lib/types";
import { Category } from "@prisma/client";
import { PopoverTrigger } from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import { forwardRef, useState } from "react";
import CreateCategoryDialog from "./CreateCategoryDialog";
import { Check, ChevronsUpDown } from "lucide-react";
import QueryError from "@/components/QueryError";
import { fetchJson } from "@/lib/queries";
import { cn } from "@/lib/utils";

interface Props extends Omit<ButtonProps, "type" | "onChange"> {
  type: TransactionType;
  value?: string;
  onChange: (value: string) => void;
}

const CategoryPicker = forwardRef<HTMLButtonElement, Props>(function CategoryPicker(
  { type, value, onChange, ...triggerProps }, ref
) {
  const [open, setOpen] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ["categories", type],
    queryFn: ({ signal }) => fetchJson<Category[]>(`/api/categories?type=${type}`, signal),
  });

  const selectedCategory = categoriesQuery.data?.find((category) => category.id === value);

  function selectCategory(name: string) {
    onChange(name);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          {...triggerProps}
          ref={ref}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={value ? `Category, ${value}` : "Category"}
          className="w-full justify-between px-3 font-normal"
        >
          {selectedCategory ? (
            <CategoryRow category={selectedCategory} />
          ) : (
            value ? "Select an available category" : "Select category"
          )}
          <ChevronsUpDown aria-hidden="true" className="opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-48 max-w-[calc(100vw-2rem)] p-0">
        <Command
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <CommandInput placeholder="Search categories…" aria-label="Search categories" />
          <CreateCategoryDialog
            type={type}
            onSuccessCallback={(category) => selectCategory(category.id)}
          />
          {categoriesQuery.isPending && <p role="status" className="p-3 text-sm">Loading categories…</p>}
          {categoriesQuery.isError && <QueryError message="Could not load categories." retry={categoriesQuery.refetch} />}
          {categoriesQuery.isSuccess && (
            <CommandEmpty>
              <p>Category not found</p>
              <p className="text-xs text-muted-foreground">Create a new category to use it here.</p>
            </CommandEmpty>
          )}
          <CommandGroup>
            <CommandList>
              {categoriesQuery.data &&
                categoriesQuery.data.map((category: Category) => (
                  <CommandItem
                    key={category.id}
                    value={category.id}
                    keywords={[category.name]}
                    onSelect={() => selectCategory(category.id)}
                  >
                    <CategoryRow category={category} />
                    <Check
                      aria-hidden="true"
                      className={cn(
                        "mr-2 w-4 h-4 opacity-0",
                        value === category.id && "opacity-100"
                      )}
                    />
                  </CommandItem>
                ))}
            </CommandList>
          </CommandGroup>
        </Command>
      </PopoverContent>
    </Popover>
  );
});

function CategoryRow({ category }: { category: Category }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="shrink-0">{category.icon}</span>
      <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{category.name}</span>
    </div>
  );
}
export default CategoryPicker;
