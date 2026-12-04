import type { ReactNode } from "react";

export function AppSurface({ children }: { children: ReactNode }) {
  return (
    <div data-app-shell="" className="contents">
      {children}
    </div>
  );
}
