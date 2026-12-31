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
} from "@/components/ui/card";
import { TransactionType } from "@/lib/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusSquare, ArchiveIcon, TrendingDown, TrendingUp } from "lucide-react";
import CreateCategoryDialog from "../_components/CreateCategoryDialog";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { Category, UserSettings } from "@prisma/client";
import Link from "next/link";
import { toast } from "sonner";
import ArchiveCategoryDialog from "../_components/ArchiveCategoryDialog";

function ManagePage() {
  return (
    <div className="workspace-container space-y-4 py-8 sm:py-10">
      <header className="space-y-1">
        <h1 className="page-heading">Manage</h1>
        <p className="text-muted-foreground">Manage your account settings and categories.</p>
      </header>
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <h2 className="section-heading">Currency</h2>
            <CardDescription>
              You can change your currency until you record your first transaction or save a budget limit.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AccountCurrency />
          </CardContent>
        </Card>
        <CategoryList type="income" />
        <CategoryList type="expense" />
      </div>
    </div>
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
  if (settings.data?.currencyLocked) return <p className="text-sm">{settings.data.currency} · Locked after your first transaction or budget limit</p>;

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
    queryKey: ["categories", type, "manage"],
    queryFn: ({ signal }) => fetchJson<Category[]>(`/api/categories?type=${type}&includeArchived=1`, signal),
  });

  const dataAvailable = categoriesQuery.data && categoriesQuery.data.length > 0;

  return (
    <SkeletonWrapper isLoading={categoriesQuery.isLoading}>
      <Card>
        <CardHeader className="p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              {type === "expense" ? (
                <TrendingDown aria-hidden="true" className="size-8 shrink-0 rounded-md bg-expense-tint p-1.5 text-expense" />
              ) : (
                <TrendingUp aria-hidden="true" className="size-8 shrink-0 rounded-md bg-income-tint p-1.5 text-income" />
              )}
              <h2 className="section-heading">{type === "income" ? "Income" : "Expense"} Categories</h2>
            </div>

            <CreateCategoryDialog
              type={type}
              trigger={
                <Button variant="outline" size="sm">
                  <PlusSquare aria-hidden="true" />
                  Add Category
                </Button>
              }
            />
          </div>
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
                  type === "income" ? "text-income" : "text-expense"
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
              <CategoryCard category={category} key={category.id} />
            ))}
          </div>
        )}
      </Card>
    </SkeletonWrapper>
  );
}

function CategoryCard({ category }: { category: Category }) {
  return (
    <div className="flex min-w-0 flex-col justify-between rounded-md border">
      <div className="flex flex-col items-center gap-2 p-3 text-center">
        <span className="text-2xl" aria-hidden="true">
          {category.icon}
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{category.name}</span>
      </div>
      {category.archivedAt ? <p className="border-t p-2 text-center text-sm text-muted-foreground">Archived</p> : <ArchiveCategoryDialog
        category={category}
        trigger={
          <Button
            className="w-full rounded-t-none border-t text-muted-foreground hover:text-expense"
            variant="ghost"
            size="sm"
            aria-label={`Archive ${category.name} category`}
          >
            <ArchiveIcon aria-hidden="true" />
            Archive
          </Button>
        }
      />}
    </div>
  );
}
export default ManagePage;
