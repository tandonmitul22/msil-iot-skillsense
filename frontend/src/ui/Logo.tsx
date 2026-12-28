import { cn } from "@/lib/cn";

/** Skillsense mark: a rising path through three level steps, in the pressable navy tile. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-11 place-items-center rounded-[16px] text-white", className)} style={{ background: "linear-gradient(135deg, var(--primary), var(--primary-dark))", boxShadow: "0 3px 0 var(--primary-dark)" }}>
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 18h4v-4h4v-4h4V6h4" />
        <circle cx="20" cy="6" r="1" fill="#f5b301" stroke="#f5b301" />
      </svg>
    </span>
  );
}
