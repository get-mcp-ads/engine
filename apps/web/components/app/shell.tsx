import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { StatusDot, type StatusState } from "@/components/app/status";
import { Figures } from "@/components/figures";
import {
  Empty as UiEmpty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("space-y-10", className)}>{children}</div>;
}

export function PageHeader({
  eyebrow,
  title,
  lede,
  actions,
}: {
  eyebrow: string;
  title: string;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
      <div className="min-w-0">
        <p className="type-label text-muted-foreground">{eyebrow}</p>
        <h1 className="type-app-title mt-2 text-balance">{title}</h1>
        {lede ? (
          <p className="text-body mt-2.5 max-w-[68ch] text-pretty text-muted-foreground">{lede}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({
  title,
  description,
  action,
  footnote,
  children,
  className,
  id,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  footnote?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 className="type-app-section">{title}</h2>
          {description ? (
            <p className="text-note mt-1 max-w-[72ch] text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="mt-3.5">{children}</div>
      {footnote ? <p className="text-micro mt-3 text-faint">{footnote}</p> : null}
    </section>
  );
}

export function CardHead({
  title,
  meta,
  action,
  className,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <span className="type-label min-w-0 truncate text-muted-foreground">{title}</span>
      {meta ? <span className="text-micro shrink-0 text-faint">{meta}</span> : null}
      {action ? <span className="shrink-0">{action}</span> : null}
    </div>
  );
}

export function Cells({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-lift">
      <div className={cn("-mr-px -mb-px grid", "grid-cols-2 lg:grid-cols-4", className)}>
        {children}
      </div>
    </div>
  );
}

export function Cell({
  label,
  value,
  suffix,
  note,
  children,
}: {
  label: ReactNode;
  value?: ReactNode;
  suffix?: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="border-r border-b border-border p-5">
      <p
        className={cn(
          "type-label flex min-w-0 items-center gap-2 text-muted-foreground",
          typeof label === "string" ? "flex-wrap" : "h-5",
        )}
      >
        {label}
      </p>
      {value !== undefined ? (
        <p className="text-fig mt-3 flex items-baseline gap-1.5 font-semibold">
          {typeof value === "string" ? <Figures value={value} /> : value}
          {suffix ? (
            <span className="text-lede font-normal text-faint">
              {typeof suffix === "string" ? <Figures value={suffix} /> : suffix}
            </span>
          ) : null}
        </p>
      ) : null}
      {note ? <p className="text-note mt-2 text-muted-foreground">{note}</p> : null}
      {children}
    </div>
  );
}

export function Grid({
  as: Tag = "div",
  children,
  className,
  ...rest
}: {
  as?: "div" | "ul";
  children: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLElement>, "children" | "className">) {
  return (
    <Tag className={cn("grid grid-cols-1 gap-2", "sm:grid-cols-2 lg:grid-cols-3", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function GridCell({
  as: Tag = "div",
  children,
  className,
  ...rest
}: {
  as?: "div" | "li";
  children: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLElement>, "children" | "className">) {
  return (
    <Tag
      {...rest}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border border-border bg-card p-5 shadow-lift",
        "transition-[background-color,border-color] duration-150 has-[a:hover]:border-border-rule",
        "[&>a]:rounded-[inherit]",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function MarkTile({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-[25%] border border-border bg-raise-2",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Panel({
  tone = "plain",
  flush = false,
  className,
  children,
  ...rest
}: {
  tone?: "plain" | "loud";
  flush?: boolean;
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<"div">, "children" | "className">) {
  return (
    <div
      {...rest}
      className={cn(
        "rounded-xl border bg-card shadow-lift",
        flush ? "overflow-hidden p-0" : "p-5",
        tone === "loud" ? "border-border-strong" : "border-border",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Rows({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & Omit<ComponentProps<"div">, "children" | "className">) {
  return (
    <ItemGroup
      {...rest}
      className={cn(
        "divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-lift",
        className,
      )}
    >
      {children}
    </ItemGroup>
  );
}

export function Row({
  media,
  title,
  note,
  actions,
  children,
  className,
  contentClassName,
}: {
  media?: ReactNode;
  title: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Item
      size="sm"
      role="listitem"
      className={cn(
        "gap-x-4 gap-y-3 rounded-none border-x-0 border-t-0 border-b border-border px-5 py-4 last:border-b-0",
        className,
      )}
    >
      {media ? <ItemMedia>{media}</ItemMedia> : null}
      <ItemContent className={cn("min-w-[12rem] flex-1 gap-1", contentClassName)}>
        <ItemTitle className="text-body block w-full min-w-0 truncate font-medium">{title}</ItemTitle>
        {note ? <ItemDescription className="text-note line-clamp-none">{note}</ItemDescription> : null}
      </ItemContent>
      {children}
      {actions ? <ItemActions className="ml-auto shrink-0 gap-1.5">{actions}</ItemActions> : null}
    </Item>
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("text-note flex items-baseline justify-between gap-4 py-2", className)}>
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export function StatusLine({
  state,
  tone = "live",
  attention = false,
  children,
  detail,
  className,
}: {
  state: StatusState;
  tone?: "live" | "done";
  attention?: boolean;
  children: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  const live = state === "on" && tone === "live";
  return (
    <span
      className={cn(
        "text-note flex min-w-0 items-start gap-2 text-muted-foreground",
        attention && "text-foreground",
        className,
      )}
    >
      <StatusDot
        state={state}
        tone={live ? "live" : undefined}
        className={cn("mt-[0.4em]", live ? undefined : "text-foreground")}
      />
      <span className="min-w-0">
        {children}
        {detail ? <span className="text-faint"> · {detail}</span> : null}
      </span>
    </span>
  );
}

export function Meter({
  used,
  ceiling,
  label,
  tone = "spend",
  className,
}: {
  used: number;
  ceiling: number;
  label: string;
  tone?: "spend" | "neutral";
  className?: string;
}) {
  const pct = ceiling > 0 ? Math.min(100, Math.round((used / ceiling) * 100)) : 0;

  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <Progress
        className={cn("min-w-10 flex-1", tone === "neutral" && "[&>div]:bg-faint")}
        value={pct}
        label={label}
      />
      <p className="num text-note shrink-0 whitespace-nowrap">
        <span className={used > 0 ? "text-foreground" : "text-muted-foreground"}>
          {used.toLocaleString("en-US")}
        </span>
        <span className="text-faint"> / {ceiling.toLocaleString("en-US")}</span>
      </p>
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <UiEmpty className={cn("border-0 px-5 py-10 md:p-10", className)}>
      <EmptyHeader className="gap-1.5">
        {icon ? (
          <EmptyMedia
            variant="icon"
            className="mb-1 rounded-[25%] border border-border bg-raise-2 text-muted-foreground"
          >
            {icon}
          </EmptyMedia>
        ) : null}
        {title ? <EmptyTitle className="text-body font-semibold">{title}</EmptyTitle> : null}
        {children ? (
          <EmptyDescription className="text-note text-muted-foreground">{children}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent className="mt-1">{action}</EmptyContent> : null}
    </UiEmpty>
  );
}
