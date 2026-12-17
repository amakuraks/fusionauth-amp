import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

type Crumb = { label: string; href?: string };

export function PageHeader({ crumbs, backHref, eyebrow, title, description, aside }: {
  crumbs: Crumb[];
  backHref?: string;
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return <header className="mb-6 grid gap-5">
    <div className="flex flex-wrap items-center gap-3">
      {backHref && <Button asChild variant="outline" size="sm"><Link href={backHref}><ArrowLeft />Back</Link></Button>}
      <Breadcrumb>
        <BreadcrumbList>
          {crumbs.map((crumb, index) => <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem className="min-w-0">
              {crumb.href
                ? <BreadcrumbLink asChild><Link href={crumb.href}>{crumb.label}</Link></BreadcrumbLink>
                : <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>}
            </BreadcrumbItem>
          </Fragment>)}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="mb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{eyebrow}</p>
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 text-sm break-words text-muted-foreground">{description}</p>}
      </div>
      {aside}
    </div>
  </header>;
}

export function CountCard({ value, label }: { value: ReactNode; label: string }) {
  return <Card size="sm" className="shrink-0 px-5 sm:min-w-36">
    <div className="text-2xl font-semibold">{value}</div>
    <div className="text-xs text-muted-foreground">{label}</div>
  </Card>;
}

/** A card whose header holds the title on the left and optional controls, such as search and filters, on the right. */
export function SectionCard({ title, description, action, className, children }: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return <Card className={cn("gap-0 py-0", className)}>
    <CardHeader className="flex flex-col gap-3 border-b py-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="grid min-w-0 gap-1">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {action && <div className="w-full lg:w-auto lg:shrink-0">{action}</div>}
    </CardHeader>
    {children}
  </Card>;
}

export function StatusBadge({ active }: { active: boolean }) {
  return <Badge variant="outline" className="gap-1.5">
    <span className={cn("size-1.5 rounded-full", active ? "bg-chart-3" : "bg-muted-foreground")} aria-hidden="true" />
    {active ? "Active" : "Inactive"}
  </Badge>;
}

export function JobStatusBadge({ status }: { status: string }) {
  const variant = status === "completed" || status === "succeeded" ? "default"
    : status === "failed" ? "destructive"
      : status === "partial" ? "secondary" : "outline";
  return <Badge variant={variant} className="capitalize">{status}</Badge>;
}

export function ErrorAlert({ children, className }: { children: ReactNode; className?: string }) {
  return <Alert variant="destructive" role="alert" className={className}>
    <CircleAlert />
    <AlertDescription className="break-words">{children}</AlertDescription>
  </Alert>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

export function Pagination({ summary, children }: { summary: ReactNode; children?: ReactNode }) {
  return <div className="flex flex-col gap-3 border-t px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
    <span>{summary}</span>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>;
}

export function NoticePage({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return <main className="grid min-h-svh place-items-center bg-muted/40 p-4">
    <Card className="w-full max-w-md gap-4 p-6 sm:p-8">
      <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{eyebrow}</p>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </Card>
  </main>;
}

export function LoginMetric({ total, days, start, end, hidden }: {
  total: number;
  days: number;
  start: string;
  end: string;
  hidden: Record<string, string | undefined>;
}) {
  return <section className="mb-6 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
    <Card className="gap-1 px-5">
      <span className="text-sm font-medium text-muted-foreground">Logins in the last {days} days</span>
      <span className="text-3xl font-semibold">{total.toLocaleString()}</span>
      <span className="text-xs text-muted-foreground">{start} to {end}. FusionAuth groups counts in its report time zone.</span>
    </Card>
    <Card className="justify-center px-5">
      <form method="get" className="flex flex-wrap items-center gap-2">
        {Object.entries(hidden).map(([name, value]) => value && <input key={name} type="hidden" name={name} value={value} />)}
        <label htmlFor="days" className="text-sm font-medium">Report range</label>
        <NativeSelect id="days" name="days" defaultValue={String(days)}>
          <NativeSelectOption value="7">Last 7 days</NativeSelectOption>
          <NativeSelectOption value="30">Last 30 days</NativeSelectOption>
          <NativeSelectOption value="90">Last 90 days</NativeSelectOption>
        </NativeSelect>
        <Button type="submit">Apply</Button>
      </form>
    </Card>
  </section>;
}
