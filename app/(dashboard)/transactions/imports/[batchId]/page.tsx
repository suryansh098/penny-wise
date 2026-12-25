"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import TransactionTable from "../../_components/TransactionTable";

export default function ImportedTransactionsPage() {
  const { batchId } = useParams<{ batchId: string }>();

  return (
    <div className="workspace-container space-y-4 py-8 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-heading text-balance">Imported Transactions</h1>
        <Button asChild variant="outline"><Link href="/transactions">All Transactions</Link></Button>
      </div>
      <TransactionTable key={batchId} batchId={batchId} />
    </div>
  );
}
