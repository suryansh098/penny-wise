import { Button } from "@/components/ui/button";

export default function QueryError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
      <p>{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => retry()}>Retry</Button>
    </div>
  );
}
