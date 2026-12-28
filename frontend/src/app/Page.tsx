import { Fragment, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { Link } from "@/lib/router";
import { Help } from "@/ui/overlay";

export type Crumb = { label: ReactNode; to?: string };

/** Page frame inside the shell: big title row (icon, title, "?" help, meta, one main action), then content.
    `crumbs` before the last one show as a small back trail. `fill` gives the content the full height. */
export function Page({ crumbs = [], title, icon, help, meta, actions, children, fill, className }: {
  crumbs?: Crumb[]; title?: ReactNode; icon?: ReactNode; help?: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; fill?: boolean; className?: string;
}) {
  const trail = title ? crumbs : crumbs.slice(0, -1);
  const heading = title ?? crumbs[crumbs.length - 1]?.label;
  const hasHead = !!(heading || actions || icon || trail.length > 0);
  // Scrolling pages: the title bar is liquid glass and stays on top while the content scrolls under it.
  const head = hasHead && <header className={cn("flex min-h-[60px] shrink-0 items-center gap-3", fill ? "px-4 pb-2" : "glass glass-bar sticky top-0 z-(--z-sticky) mx-4 mb-3 rounded-xl px-3 py-2")}>
        {trail.length > 0 && trail[trail.length - 1].to && (
          <Link to={trail[trail.length - 1].to!} className="grid size-9 shrink-0 place-items-center rounded-full bg-white/70 text-fg-2 shadow-[inset_0_0_0_1px_var(--line)] hover:bg-white hover:text-fg" aria-label="Back"><ChevronLeft className="size-5" /></Link>
        )}
        {icon && <span className="grid size-11 shrink-0 place-items-center rounded-[16px] bg-surface text-primary-text shadow-card [&_svg]:size-6">{icon}</span>}
        <div className="min-w-0">
          {trail.length > 0 && (
            <div className="t-meta flex items-center gap-1 font-semibold">
              {trail.map((c, i) => (
                <Fragment key={i}>{i > 0 && <ChevronRight className="size-3.5" />}{c.to ? <Link to={c.to} className="hover:text-primary-text">{c.label}</Link> : <span>{c.label}</span>}</Fragment>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <h1 className="t-page truncate">{heading}</h1>
            {help && <Help>{help}</Help>}
            {meta}
          </div>
        </div>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      </header>;
  return (
    <div className="page-enter flex h-full min-h-0 flex-col">
      {fill ? <>{head}<div className="min-h-0 flex-1 px-2 pb-2">{children}</div></> : (
        <div data-scroll-root className="min-h-0 flex-1 overflow-y-auto">
          {head}
          <div className={cn("mx-auto w-full max-w-[1500px] px-4 pb-8", className)}>{children}</div>
        </div>
      )}
    </div>
  );
}

/** Title row inside a page (older screens). The description goes behind "?". */
export function PageTitle({ title, description, actions, meta }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-6">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="t-section truncate">{title}</h2>
        {description && <Help>{description}</Help>}
        {meta}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Card header row. */
export function CardHeader({ title, meta, actions, className }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-14 items-center gap-3 border-b border-line px-5 py-3", className)}>
      <h2 className="t-section">{title}</h2>
      {meta && <span className="text-fg-3">{meta}</span>}
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}
