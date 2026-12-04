import { Skeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <div>
      <p role="status" className="sr-only">
        Loading your workspace.
      </p>

      <div aria-hidden="true">
        <div>
          <Skeleton className="h-3 w-20 rounded-full" />
          <Skeleton className="mt-3.5 h-8 w-72" />
          <Skeleton className="mt-3.5 h-3.5 w-full max-w-md rounded-full" />
        </div>

        <div className="mt-10 grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="-mt-px -ml-px border-t border-l border-border p-5">
              <Skeleton className="h-3 w-20 rounded-full" />
              <Skeleton className="mt-3.5 h-6 w-16" />
              <Skeleton className="mt-3 h-3 w-28 rounded-full" />
            </div>
          ))}
        </div>

        <div className="mt-10">
          <Skeleton className="h-4 w-32 rounded-full" />
          <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-4 px-5 py-4">
                <Skeleton className="size-7 shrink-0 rounded-[25%]" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-3.5 w-36 rounded-full" />
                  <Skeleton className="mt-2 h-3 w-full max-w-sm rounded-full" />
                </div>
                <Skeleton className="h-5 w-24 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
