"use client";
import { useId, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamWorkspace, WorkspaceGrant } from "@/lib/team-access";

export function WorkspaceAccess({
  workspaces,
  value,
  onChange,
  disabled = false,
}: {
  workspaces: TeamWorkspace[];
  value: WorkspaceGrant[];
  onChange: (grants: WorkspaceGrant[]) => void;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const prefix = useId();
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-body font-medium">Workspace access</span>
        <span className="text-note text-faint">
          <span className="num">{value.length}</span> selected
        </span>
      </div>
      {workspaces.length > 4 && (
        <Input
          aria-label="Search workspaces"
          placeholder="Search workspaces…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border-rule bg-card">
        {workspaces
          .filter((w) => w.name.toLowerCase().includes(search.toLowerCase()))
          .map((w) => {
            const grant = value.find((g) => g.workspaceId === w.id);
            return (
              <div key={w.id} className="flex min-h-12 items-center gap-3 px-3.5 py-2">
                <Checkbox
                  id={`${prefix}-${w.id}`}
                  aria-label={w.name}
                  checked={!!grant}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked
                        ? [...value, { workspaceId: w.id, permission: "read" }]
                        : value.filter((g) => g.workspaceId !== w.id),
                    )
                  }
                />
                <label
                  htmlFor={`${prefix}-${w.id}`}
                  className="text-body min-w-0 flex-1 cursor-pointer break-words"
                >
                  {w.name}
                </label>
                {grant && (
                  <Select
                    value={grant.permission}
                    disabled={disabled}
                    onValueChange={(permission) =>
                      onChange(
                        value.map((g) =>
                          g.workspaceId === w.id
                            ? {
                                ...g,
                                permission: permission as "read" | "write",
                              }
                            : g,
                        ),
                      )
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={`Permission for ${w.name}`}
                      className="text-note w-36 shrink-0"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="read">Read only</SelectItem>
                      <SelectItem value="write">Read + Write</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
            );
          })}
        {!workspaces.some((w) =>
          w.name.toLowerCase().includes(search.toLowerCase()),
        ) && (
          <p className="text-note p-4 text-muted-foreground">
            No workspaces found.
          </p>
        )}
      </div>
      <p className="text-micro text-muted-foreground">
        Read only allows reports. Read + Write also allows changes to ads and
        synchronizations.
      </p>
    </div>
  );
}
