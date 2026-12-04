import { StatusLine } from "@/components/app/shell";
import { cn } from "@/lib/utils";

export type SourceState = "live" | "empty" | "pending" | "expired" | "revoked" | "absent";

const LABEL: Record<SourceState, { text: string; dot: "on" | "idle" | "off"; note?: string }> = {
  live: { text: "Connected", dot: "on" },
  empty: { text: "Not connected", dot: "idle", note: "no account chosen yet" },
  pending: { text: "Pending", dot: "idle" },
  expired: { text: "Expired", dot: "off", note: "reconnect to restore access" },
  revoked: { text: "Disconnected", dot: "off", note: "reconnect to restore access" },
  absent: { text: "Not connected", dot: "off" },
};

export function sourceState(
  connection: { status: string; accountIds: string[] } | undefined,
): SourceState {
  if (!connection) return "absent";
  if (connection.status !== "active") {
    return connection.status === "pending"
      ? "pending"
      : connection.status === "expired"
        ? "expired"
        : "revoked";
  }
  return connection.accountIds.length > 0 ? "live" : "empty";
}

export function SourceLine({
  state,
  accounts,
  className,
}: {
  state: SourceState;
  accounts?: number;
  className?: string;
}) {
  const { text, dot, note } = LABEL[state];
  const detail =
    state === "live" && accounts !== undefined ? (
      <>
        <span className="num">{accounts}</span> account{accounts === 1 ? "" : "s"}
      </>
    ) : (
      note
    );

  return (
    <StatusLine state={dot} detail={detail} className={cn(className)}>
      {text}
    </StatusLine>
  );
}
