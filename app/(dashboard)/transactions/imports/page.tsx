import { redirect } from "next/navigation";
import { parseImportHistoryPage } from "@/lib/import-review";
import ImportHistory from "./ImportHistory";

export default async function ImportHistoryPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { page: requested } = await searchParams;
  const page = parseImportHistoryPage(Array.isArray(requested) ? requested[0] : requested ?? null);
  if (page === null) redirect("/transactions/imports");

  return <ImportHistory page={page} />;
}
