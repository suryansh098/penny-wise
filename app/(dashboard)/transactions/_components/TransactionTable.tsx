"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { GetTransactionHistoryResponseType } from "@/app/api/transactions-history/route";
import QueryError from "@/components/QueryError";
import { fetchJson, HttpError } from "@/lib/queries";
import { includesSelectedValue, transactionCsv, transactionCsvConfig } from "@/lib/transaction-table";
import { useQuery } from "@tanstack/react-query";
import {
  ColumnDef,
  ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  SortingState,
  type Table as TableModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTableColumnHeader } from "@/components/datatable/ColumnHeader";
import { cn } from "@/lib/utils";
import { DataTableFacetedFilter } from "@/components/datatable/FacetedFilters";
import { DataTableColumnItems, DataTableViewOptions } from "@/components/datatable/ColumnToggle";
import { DataTablePagination } from "@/components/datatable/Pagination";
import { download } from "export-to-csv";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ArrowDown, ArrowUp, ArrowUpDown, DownloadIcon, ListFilter, MoreHorizontal, TrashIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import DeleteTransactionDialog from "./DeleteTransactionDialog";
import ImportStatementDialog from "./ImportStatementDialog";

type Props = {
  batchId?: never;
  from: string;
  to: string;
  dateControl?: ReactNode;
  expenseFilter?: { categoryId: string | null };
} | { batchId: string; from?: never; to?: never; dateControl?: never; expenseFilter?: never };

type TransactionHistoryRow = GetTransactionHistoryResponseType[0];

const emptyData: TransactionHistoryRow[] = [];

const columns: ColumnDef<TransactionHistoryRow>[] = [
  {
    accessorKey: "category",
    filterFn: includesSelectedValue,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Category" />
    ),
    cell: ({ row }) => (
      <div className="flex min-w-0 items-baseline gap-2 font-medium">
        <span aria-hidden="true" className="shrink-0">{row.original.categoryIcon}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{row.original.category}</span>
      </div>
    ),
  },
  {
    accessorKey: "description",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Description" />
    ),
    cell: ({ row }) => (
      <div className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{row.original.description || "—"}</div>
    ),
  },
  {
    accessorKey: "date",
    header: "Date",
    cell: ({ row }) => {
      const date = new Date(row.original.date);
      const formattedDate = date.toLocaleDateString("default", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      return <time dateTime={date.toISOString()} className="text-muted-foreground">{formattedDate}</time>;
    },
  },
  {
    accessorKey: "type",
    filterFn: includesSelectedValue,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Type" />
    ),
    cell: ({ row }) => (
      <Badge variant={row.original.type === "income" ? "income" : "expense"} className="capitalize">{row.original.type}</Badge>
    ),
  },
  {
    accessorKey: "amount",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Amount" className="justify-end" />
    ),
    cell: ({ row }) => (
      <p className="currency text-right font-medium">
        {row.original.formattedAmount}
      </p>
    ),
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => <RowActions transaction={row.original} />,
  },
];

function TransactionTable({ from, to, dateControl, batchId, expenseFilter }: Props) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    const wide = matchMedia("(min-width: 1024px)");
    const closeCompactControls = () => {
      if (wide.matches) {
        setFiltersOpen(false);
        setMoreOpen(false);
      }
    };
    wide.addEventListener("change", closeCompactControls);
    return () => wide.removeEventListener("change", closeCompactControls);
  }, []);

  const params = new URLSearchParams(batchId !== undefined ? { batch: batchId } : { from, to });
  if (expenseFilter) {
    if (expenseFilter.categoryId) params.set("categoryId", expenseFilter.categoryId);
    else params.set("uncategorized", "1");
  }
  const scope = params.toString();
  const transactionQuery = useQuery({
    queryKey: ["transactions", "history", scope],
    queryFn: async ({ signal }) => {
      try {
        return await fetchJson<GetTransactionHistoryResponseType>(`/api/transactions-history?${scope}`, signal);
      } catch (error) {
        if (batchId && error instanceof HttpError && (error.status === 400 || error.status === 404)) return null;
        throw error;
      }
    },
  });

  const table = useReactTable({
    data: transactionQuery.data || emptyData,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    state: {
      sorting,
      columnFilters,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const categoriesOptions = useMemo(() => {
    const categoriesMap = new Map<string, { value: string; label: string }>();
    transactionQuery.data?.forEach((transaction) => {
      categoriesMap.set(transaction.category, {
        value: transaction.category,
        label: `${transaction.categoryIcon} ${transaction.category}`,
      });
    });

    return Array.from(categoriesMap.values());
  }, [transactionQuery.data]);

  const visibleColumns = table.getVisibleLeafColumns();
  const rows = table.getRowModel().rows;

  if (transactionQuery.data === null) {
    return (
      <div className="space-y-3 rounded-lg border p-4">
        <p role="status">This import is unavailable. Open Import History to find your saved imports.</p>
        <Button asChild variant="outline"><Link href="/transactions/imports">Import History</Link></Button>
      </div>
    );
  }

  const facetControls = !expenseFilter && (
    <>
      <DataTableFacetedFilter title="Category" column={table.getColumn("category")} options={categoriesOptions} />
      <DataTableFacetedFilter title="Type" column={table.getColumn("type")} options={[
        { label: "Income", value: "income" },
        { label: "Expense", value: "expense" },
      ]} />
    </>
  );
  const filteredRows = table.getFilteredRowModel().rows;
  const canExport = transactionQuery.isSuccess && filteredRows.length > 0;
  const exportCsv = () => download(transactionCsvConfig)(transactionCsv(filteredRows.map((row) => row.original)));
  const activeFilters = columnFilters.length;

  return (
    <div className="space-y-4">
      <div id="transaction-filters" tabIndex={-1} aria-label="Transaction filters and actions" role="group"
        className="flex flex-wrap items-center gap-2">
        {dateControl && <div className="w-full sm:w-auto">{dateControl}</div>}
        <div className="hidden items-center gap-2 lg:flex">{facetControls}</div>
        <div className="flex items-center gap-1 lg:hidden">
          <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm">
                <ListFilter aria-hidden="true" className="max-[359px]:hidden" /> Filters
                {activeFilters > 0 && <Badge variant="secondary" className="px-1.5 font-normal">{activeFilters}</Badge>}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] rounded-t-xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5"
              onCloseAutoFocus={(event) => {
                if (matchMedia("(min-width: 1024px)").matches) {
                  event.preventDefault();
                  document.getElementById("transaction-filters")?.focus();
                }
              }}>
              <SheetHeader className="pr-12 text-left">
                <SheetTitle>Filters and Sort</SheetTitle>
                <SheetDescription>Choose which transactions to show and how to order them.</SheetDescription>
              </SheetHeader>
              <div className="my-4 flex flex-wrap gap-2">
                {facetControls}
                <MobileSortMenu table={table} />
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                {activeFilters > 0 && <Button variant="ghost" onClick={() => setColumnFilters([])}>Clear Filters</Button>}
                <SheetClose asChild><Button>Done</Button></SheetClose>
              </div>
            </SheetContent>
          </Sheet>
          <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm"><MoreHorizontal aria-hidden="true" className="max-[359px]:hidden" /> More</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44">
              <DropdownMenuItem asChild className="min-h-11">
                <Link href="/transactions/imports">Import History</Link>
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="min-h-11">Columns</DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent><DataTableColumnItems table={table} /></DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuItem className="min-h-11" disabled={!canExport} onSelect={exportCsv}>
                <DownloadIcon aria-hidden="true" /> Export CSV
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="hidden items-center gap-1 lg:flex">
            <DataTableViewOptions table={table} />
            <Button variant="ghost" size="sm" disabled={!canExport} onClick={exportCsv}>
              <DownloadIcon aria-hidden="true" /> Export CSV
            </Button>
            <Button asChild variant="ghost" size="sm"><Link href="/transactions/imports">Import History</Link></Button>
          </div>
          {!batchId && <ImportStatementDialog />}
        </div>
      </div>
      {transactionQuery.isLoading ? (
        <div role="status" className="space-y-3 rounded-lg border p-4">
          <span className="sr-only">Loading transactions…</span>
          {[1, 2, 3].map((row) => <Skeleton key={row} className="h-12 w-full" />)}
        </div>
      ) : transactionQuery.isError ? (
        <QueryError message="Could not load transactions." retry={transactionQuery.refetch} />
      ) : (
        <>
          <div className="rounded-lg border">
            <Table aria-label="Transactions" role="table" className="block table-fixed lg:table">
              <TableHeader role="rowgroup" className="sr-only bg-muted lg:not-sr-only">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} role="row" className="hover:bg-muted">
                    {headerGroup.headers.map((header) => {
                      const sort = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          role="columnheader"
                          scope="col"
                          aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : undefined}
                          className={cn(
                            "h-11 px-3",
                            header.id === "date" && "w-28",
                            header.id === "type" && "w-24",
                            header.id === "actions" && "w-16"
                          )}
                        >
                          <span className="lg:hidden">{columnLabels[header.id]}</span>
                          <div className="hidden lg:block">
                            {header.id === "actions" ? <span className="sr-only">Actions</span> :
                              flexRender(header.column.columnDef.header, header.getContext())}
                          </div>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody role="rowgroup" className="block lg:table-row-group">
                {rows.length > 0 ? (
                  rows.map((row) => (
                    <TableRow
                      key={row.id}
                      role="row"
                      data-state={row.getIsSelected() && "selected"}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,38%)_auto] items-start gap-x-2 gap-y-1 px-3 py-3 lg:table-row"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          role="cell"
                          className={cn(
                            "min-w-0 p-0 lg:px-3 lg:py-2.5",
                            mobileCellClasses[cell.column.id],
                            cell.column.id === "description" && !row.original.description && "sr-only lg:not-sr-only"
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow role="row" className="block hover:bg-transparent lg:table-row">
                    <TableCell role="cell" colSpan={visibleColumns.length} className="block py-12 text-center lg:table-cell">
                      <p className="font-medium">{batchId && !transactionQuery.data?.length ? "No transactions remain in this import" : "No transactions found"}</p>
                      <p className="mt-1 text-muted-foreground">
                        {!batchId ? "Choose a different date range or adjust the filters." :
                          transactionQuery.data?.length ? "Adjust the filters to see more transactions in this import." :
                            "Import History shows the original counts and totals."}
                      </p>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <DataTablePagination table={table} />
        </>
      )}
    </div>
  );
}

const columnLabels: Record<string, string> = {
  category: "Category",
  description: "Description",
  date: "Date",
  type: "Type",
  amount: "Amount",
  actions: "Actions",
};

const mobileCellClasses: Record<string, string> = {
  category: "col-start-1 row-start-1 self-center",
  description: "col-span-2 col-start-1 row-start-3 text-xs lg:text-sm",
  date: "col-start-1 row-start-2 self-center text-xs lg:text-sm",
  type: "col-start-2 row-start-2 justify-self-end",
  amount: "col-start-2 row-start-1 self-center",
  actions: "col-start-3 row-span-2 row-start-1 justify-self-end text-right",
};

function MobileSortMenu({ table }: { table: TableModel<TransactionHistoryRow> }) {
  const sortableColumns = table.getVisibleLeafColumns().filter(
    (column) => column.getCanSort() && column.id !== "date"
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={!sortableColumns.length}>
          <ArrowUpDown aria-hidden="true" />
          Sort
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        {sortableColumns.map((column) => {
          const direction = column.getIsSorted();
          return (
            <DropdownMenuSub key={column.id}>
              <DropdownMenuSubTrigger className="min-h-11">
                {columnLabels[column.id]}
                {direction === "asc" && <ArrowUp aria-label="Ascending" className="size-3.5" />}
                {direction === "desc" && <ArrowDown aria-label="Descending" className="size-3.5" />}
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent>
                  <DropdownMenuItem className="min-h-11" onSelect={() => column.toggleSorting(false)}>Ascending</DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" onSelect={() => column.toggleSorting(true)}>Descending</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RowActions({ transaction }: { transaction: TransactionHistoryRow }) {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const actionTrigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <DeleteTransactionDialog
        open={showDeleteDialog}
        setOpen={setShowDeleteDialog}
        transaction={transaction}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (actionTrigger.current ?? document.getElementById("transaction-filters"))?.focus();
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={actionTrigger} variant="ghost" size="icon" aria-label="Transaction actions">
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="flex items-center gap-2"
            onSelect={() => {
              setShowDeleteDialog(true);
            }}
          >
            <TrashIcon aria-hidden="true" className="h-4 w-4 text-muted-foreground" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export default TransactionTable;
