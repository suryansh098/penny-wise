import { Skeleton } from "@/components/ui/skeleton";

function loading() {
  return (
    <div className="workspace-container space-y-6 py-8 sm:py-10" role="status">
      <span className="sr-only">Loading page…</span>
      <Skeleton className="h-9 w-40" />
      <Skeleton className="h-32 w-full" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  );
}

export default loading;
