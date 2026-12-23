"use client";

import CurrencyComboBox from "@/components/CurrencyComboBox";
import QueryError from "@/components/QueryError";
import { UpdateUserCurrency } from "@/app/wizard/_actions/userSettings";
import { fetchJson, invalidateFinancialQueries } from "@/lib/queries";
import SkeletonWrapper from "@/components/SkeletonWrapper";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TransactionType } from "@/lib/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusSquare, TrashIcon, TrendingDown, TrendingUp } from "lucide-react";
import CreateCategoryDialog from "../_components/CreateCategoryDialog";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { Category, UserSettings } from "@prisma/client";
import Link from "next/link";
import { toast } from "sonner";
import DeleteCategoryDialog from "../_components/DeleteCategoryDialog";

function ManagePage() {
  return (
    <>
      {/* HEADER */}
      <div className="border-b bg-card px">
        <div className="container mx-auto flex flex-wrap items-center justify-between gap-6 p-8">
          <div>
            <h2 className="text-3xl font-bold">Manage</h2>
            <p className="text-muted-foreground">
              Manage your account settings and categories
            </p>
          </div>
        </div>
      </div>
      {/* END */}
      <div className="container mx-auto flex flex-col gap-4 py-4 px-8">
        <Card>
          <CardHeader>
            <CardTitle>Currency</CardTitle>
            <CardDescription>
              You can change your currency until you record your first transaction.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AccountCurrency />
          </CardContent>
        </Card>
        <CategoryList type="income" />
        <CategoryList type="expense" />
      </div>
    </>
  );
}

function AccountCurrency() {
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["userSettings"],
    queryFn: ({ signal }) => fetchJson<UserSettings | null>("/api/user-settings", signal),
  });
  const save = useMutation({
    mutationFn: UpdateUserCurrency,
    onSuccess: (result) => {
      if (result.error) {
        toast.error(result.error, { id: "update-currency" });
      } else {
        client.setQueryData(["userSettings"], result.settings);
        toast.success("Currency updated", { id: "update-currency" });
      }
      return invalidateFinancialQueries(client);
    },
    onError: () => toast.error("Could not update currency. Try again.", { id: "update-currency" }),
  });

  if (settings.isError) return <QueryError message="Could not load currency." retry={settings.refetch} />;
  if (settings.isSuccess && !settings.data) return <Link href="/wizard" className="underline">Set up your currency</Link>;
  if (settings.data?.currencyLocked) return <p className="text-sm">{settings.data.currency} · Locked after your first transaction</p>;

  return (
    <SkeletonWrapper isLoading={settings.isPending}>
      <CurrencyComboBox
        value={settings.data?.currency ?? ""}
        disabled={settings.isPending || save.isPending}
        onChange={(currency) => {
          toast.loading("Updating currency…", { id: "update-currency" });
          save.mutate(currency);
        }}
      />
    </SkeletonWrapper>
  );
}

function CategoryList({ type }: { type: TransactionType }) {
  const categoriesQuery = useQuery({
    queryKey: ["categories", type],
    queryFn: ({ signal }) => fetchJson<Category[]>(`/api/categories?type=${type}`, signal),
  });

  const dataAvailable = categoriesQuery.data && categoriesQuery.data.length > 0;

  return (
    <SkeletonWrapper isLoading={categoriesQuery.isLoading}>
      <Card>
        <CardHeader className="p-4 sm:p-6">
          <CardTitle className="flex items-center justify-between gap-2 text-base sm:text-2xl">
            <div className="flex min-w-0 items-center gap-2">
              {type === "expense" ? (
                <TrendingDown className="size-7 shrink-0 rounded-lg bg-muted p-1 text-muted-foreground sm:size-12 sm:p-2" />
              ) : (
                <TrendingUp className="size-7 shrink-0 rounded-lg bg-income/10 p-1 text-income sm:size-12 sm:p-2" />
              )}
              <div>
                {type === "income" ? "Incomes" : "Expenses"} categories
                <div className="text-sm text-muted-foreground">
                  Sorted by name
                </div>
              </div>
            </div>

            <CreateCategoryDialog
              type={type}
              trigger={
                <Button className="shrink-0 px-2 sm:px-4">
                  <PlusSquare aria-hidden="true" className="hidden sm:block" />
                  Create category
                </Button>
              }
            />
          </CardTitle>
        </CardHeader>
        <Separator />
        {categoriesQuery.isError && <QueryError message="Could not load categories." retry={categoriesQuery.refetch} />}
        {!categoriesQuery.isError && !dataAvailable && (
          <div className="flex h-40 w-full flex-col items-center justify-center">
            <p>
              No{" "}
              <span
                className={cn(
                  "m-1",
                  type === "income" ? "text-income" : "text-muted-foreground"
                )}
              >
                {type}
              </span>
              categories yet
            </p>

            <p className="text-sm text-muted-foreground">
              Create one to get started
            </p>
          </div>
        )}

        {dataAvailable && (
          <div className="grid grid-flow-row gap-2 p-2 sm:grid-flow-row sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {categoriesQuery.data.map((category: Category) => (
              <CategoryCard category={category} key={category.name} />
            ))}
          </div>
        )}
      </Card>
    </SkeletonWrapper>
  );
}

function CategoryCard({ category }: { category: Category }) {
  return (
    <div className="flex border-separate flex-col justify-between rounded-md border shadow-md shadow-black/[0.1] dark:shadow-white/[0.1]">
      <div className="flex flex-col items-center gap-2 p-4">
        <span className="text-3xl" role="img">
          {category.icon}
        </span>
        <span>{category.name}</span>
      </div>
      <DeleteCategoryDialog
        category={category}
        trigger={
          <Button
            className="flex w-full border-separate items-center gap-2 rounded-t-none text-muted-foreground hover:bg-red-500/20"
            variant="secondary"
          >
            <TrashIcon className="h-4 w-4" />
            Remove
          </Button>
        }
      />
    </div>
  );
}
export default ManagePage;
