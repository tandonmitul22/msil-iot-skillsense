import { HOME_ON, TEST_MENU } from "./flags";
import { TestMenu, useTestClock } from "./TestMenu";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { BarChart3, Check, ClipboardCheck, Database, MapPin, FileText, GitBranch, GraduationCap, Home, Layers, LogOut, Monitor, Route, Search, Settings2, Users } from "lucide-react";
import { PEOPLE, PLANTS, SHOPS, plantOf, type Shop } from "@/data/org";
import { cn } from "@/lib/cn";
import { Link, navigate, usePath } from "@/lib/router";
import { SCALE_CHOICES, useScale, type ScalePref } from "@/lib/scale";
import { runRefreshers } from "@/store/refreshers";
import { useSession, useMe, useMyShops, useShop, toast } from "@/store/core";
import { signOut, useAuth } from "@/api/auth";
import { startLivePoll } from "@/api/remote";
import { useMyPaperRows } from "@/store/papers";
import { useTrainingSummary } from "@/store/trainings";
import { Avatar, Kbd, Select } from "@/ui";
import { Dialog, Menu } from "@/ui/overlay";
import { Logo } from "@/ui/Logo";
import { CommandPalette } from "./CommandPalette";
import { Notifications } from "./Notifications";


/** Display size: Auto follows the window size (see lib/scale.ts); a fixed size is kept in this browser. */
function DisplaySize() {
  const { pref, auto, setPref } = useScale();
  const opts: { v: ScalePref; label: string }[] = [{ v: "auto", label: `Auto ${Math.round(auto * 100)}%` }, ...SCALE_CHOICES.map((v) => ({ v, label: `${Math.round(v * 100)}%` }))];
  return (
    <div className="mb-1 border-b border-line px-2.5 pt-1 pb-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[0.875em] font-bold text-fg-3"><Monitor className="size-3.5" />Display size</div>
      <div className="flex flex-wrap gap-1">
        {opts.map((o) => (
          <button key={String(o.v)} type="button" onClick={() => setPref(o.v)} className={cn("h-8 rounded-full px-2.5 text-[0.875em] font-bold text-fg-2 shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", pref === o.v && "bg-primary text-white shadow-none hover:bg-primary")}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

/** Global site filter, as in every IoTSPACE module: Location → Plant → Shop. Only the user's own shops are offered;
    changing Location or Plant jumps to the first shop that fits. */
function SiteFilter({ shops, shop, onShop }: { shops: Shop[]; shop: Shop; onShop: (id: string) => void }) {
  const plants = PLANTS.filter((p) => shops.some((s) => s.plantId === p.id));
  const locations = [...new Set(plants.map((p) => p.location))];
  const loc = plantOf(shop).location;
  // One line per filter: small label and the value inside one pill, so the row sits centred in the bar.
  const box = (label: string, value: string, opts: { v: string; l: string }[], on: (v: string) => void) => (
    <label className="flex h-10 items-center gap-1.5 rounded-full bg-white/75 pl-3 shadow-[inset_0_0_0_1px_var(--line)] hover:bg-white">
      <span className="text-[max(12px,0.75em)] font-bold text-fg-3">{label}</span>
      <Select bare aria-label={label} className="w-auto pr-2" value={value} onChange={(e) => on(e.target.value)}>
        {opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </Select>
    </label>
  );
  return (
    <div className="flex items-center gap-1.5">
      {box("Location", loc, locations.map((l) => ({ v: l, l })), (l) => onShop(shops.find((s) => plantOf(s).location === l)!.id))}
      {box("Plant", shop.plantId, plants.filter((p) => p.location === loc).map((p) => ({ v: p.id, l: p.name })), (p) => onShop(shops.find((s) => s.plantId === p)!.id))}
      {box("Shop", shop.id, shops.filter((s) => s.plantId === shop.plantId).map((s) => ({ v: s.id, l: s.name })), onShop)}
    </div>
  );
}

/** Papers the signed-in person owns that are missing, returned or outdated. */
export const useMyPaperTodo = () => {
  const shop = useShop();
  const rows = useMyPaperRows(shop.id);
  return rows.filter((r) => ["missing", "copy", "changes", "wis", "draft"].includes(r.status));
};

type Mode = "training" | "setup";
/** Training pages live under /training (not /trainings, which is the Configurator's list). */
const modeOf = (path: string): Mode => (/^\/training(\/|$)/.test(path) ? "training" : "setup");
// A fresh open (no page in the address) starts in the mode the person chose last (28 Dec). The first time, they are asked.
const START_KEY = "sk-start";
const freshOpen = !window.location.hash || window.location.hash === "#";
const firstVisit = freshOpen && !localStorage.getItem(START_KEY);
if (freshOpen) window.location.replace(localStorage.getItem(START_KEY) === "setup" ? (HOME_ON ? "#/" : "#/trainings") : "#/training");
const remember = (m: Mode) => localStorage.setItem(START_KEY, m);

/** First visit: what do you want to do? Remembered, and the Mode switch in the top bar changes it later. */
function StartChoice({ onPick }: { onPick: (m: Mode) => void }) {
  const tile = (m: Mode, Icon: typeof Settings2, head: string, sub: string) => (
    <button type="button" onClick={() => onPick(m)} className="flex flex-1 flex-col items-center gap-3 rounded-[18px] bg-subtle p-6 text-center shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-primary-soft hover:shadow-[inset_0_0_0_2px_var(--primary)] [&_svg]:size-9 [&_svg]:text-primary-text">
      <Icon /><span className="text-[1.25em] font-extrabold">{head}</span><span className="text-fg-2">{sub}</span>
    </button>
  );
  return (
    <Dialog open onClose={() => onPick("training")} width={640} title="What do you want to do?" description="You can switch any time with the Run training / Setup switch at the top.">
      <div className="flex gap-3">
        {tile("setup", Settings2, "Configure training", "Trainings, pathways, papers, workflows")}
        {tile("training", GraduationCap, "Run today's training", "Batches, tests, scoring, results")}
      </div>
    </Dialog>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePath();
  const shop = useShop();
  const me = useMe();
  const myShops = useMyShops();
  const clockShift = useTestClock((s) => s.shift);
  const { setShop, setPerson } = useSession.getState();
  const tr = useTrainingSummary(shop.id);
  const papers = useMyPaperTodo().length;
  const [palette, setPalette] = useState(false);
  const [asking, setAsking] = useState(firstVisit);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((o) => !o); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  // Text cut short with "…" (truncate / line-clamp) shows its full words on hover, everywhere in the app.
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.<HTMLElement>(".truncate, [class*='line-clamp-']");
      if (!el || el.title || el.parentElement?.closest("[title]")) return; // an existing tooltip wins
      const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      if (cut) { const t = el.textContent?.trim(); if (t) el.title = t; }
    };
    document.addEventListener("mouseover", h);
    return () => document.removeEventListener("mouseover", h);
  }, []);

  // Role switches (admin Roles screen): a screen shows only when a role of the user has it on.
  const apiMe = useAuth((s) => s.me);
  const caps = new Set((apiMe?.shops ?? []).flatMap((s) => [...s.caps, ...(s.role_codes.includes("central") ? ["*"] : [])]));
  const shows = (to: string) => {
    if (!apiMe || caps.has("*") || !caps.has("fn:_set")) return true; // prototype data, central, or roles not set up yet
    const key = ({ "/trainings": "trainings", "/pathways": "pathways", "/papers": "papers", "/workflows": "workflows", "/stations": "stations",
      "/masters": "masters", "/training": "evaluator", "/training/overview": "overview", "/training/people": "employees" } as Record<string, string>)[to];
    return !key || caps.has(`scr:${key}`);
  };
  const nav = [
    ...(HOME_ON ? [{ to: "/", icon: Home, label: "Home" }] : []),
    { to: "/trainings", icon: Layers, label: "Trainings", count: tr.drafts, what: "drafts to send" },
    { to: "/pathways", icon: Route, label: "Pathways" },
    { to: "/papers", icon: FileText, label: "Papers", count: papers, what: "papers need you" },
    { to: "/workflows", icon: GitBranch, label: "Workflows" },
    { to: "/stations", icon: MapPin, label: "Stations" },
    { to: "/masters", icon: Database, label: "Roles" },
  ].filter((n) => shows(n.to));
  const active = (to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));
  const trainingNav = [
    { to: "/training", icon: ClipboardCheck, label: "Evaluator", on: path === "/training" || path.startsWith("/training/batch") || path.startsWith("/training/new") || path.startsWith("/training/slides") || path.startsWith("/training/assessment") },
    { to: "/training/overview", icon: BarChart3, label: "Overview", on: path.startsWith("/training/overview") },
    { to: "/training/people", icon: Users, label: "Employees", on: path.startsWith("/training/people") },
  ].filter((n) => shows(n.to));
  // Two modes: Training (used every day) and Setup (the Configurator, used now and then). The rail shows one at a time.
  const mode = modeOf(path);
  useEffect(() => { localStorage.setItem(`sk-last-${mode}`, path); }, [mode, path]);
  // The refresher workflow moves on (notices, automatic training / batch) when the app opens and on each new screen.
  useEffect(() => { runRefreshers(shop.id); }, [shop.id, mode, path]);
  // Issue 5: requests and notices other people send show in the bell and inbox within 30 s (tab visible only).
  useEffect(() => startLivePoll(["approvals", "notices"], 30_000), []);
  const setupCount = nav.reduce((a, n) => a + (n.count ?? 0), 0);
  const go = (m: Mode) => { remember(m); return m !== mode && navigate(localStorage.getItem(`sk-last-${m}`) ?? (m === "training" ? "/training" : "/")); };

  return (
    // Option I: solid blue side bar with a soft shadow; glass top bar with a hairline under it; nothing floats.
    <div className="app-wash frame-i flex h-[calc(100vh/var(--zoom,1))] overflow-hidden text-fg">
      {/* First Tab stop: keyboard users can jump past the rail and top bar. Hidden until focused. */}
      <a href="#main" onClick={(e) => { e.preventDefault(); (document.querySelector<HTMLElement>("#main [data-scroll-root] :is(a,button,input,select,textarea)") ?? document.getElementById("main"))?.focus(); }}
        className="fixed top-3 left-3 z-(--z-popover) -translate-y-20 rounded-full bg-primary px-4 py-2 font-bold text-primary-fg shadow-pop transition-transform focus:translate-y-0">Skip to main content</a>
      <aside className="relative z-(--z-bar) flex w-[84px] shrink-0 flex-col items-stretch gap-1 px-2 py-3">
        <Link to={mode === "training" ? "/training" : HOME_ON ? "/" : "/trainings"} className="mx-auto mb-3 flex flex-col items-center gap-2.5" aria-label="Skillsense home">
          <Logo />
          {/* Brand name under the mark: "Skill" in ink, "sense" in the brand blue. */}
          <span className="font-display text-[12.5px] leading-none tracking-[-0.01em] text-white">Skill<span className="text-accent">sense</span></span>
        </Link>
        <span className="mx-2 mb-1 h-px bg-white/25" />
        {mode === "setup"
          ? nav.map((n) => (
            <Link key={n.to} to={n.to} className={cn("rail-item", (active(n.to) || (n.to === "/trainings" && path.startsWith("/assessments"))) && "is-on")}>
              <n.icon /><span className={n.label.length > 9 ? "rail-long" : undefined}>{n.label}</span>
              {!!n.count && <span title={`${n.count} ${(n as { what?: string }).what ?? "need you"}`} aria-label={`${n.count} ${(n as { what?: string }).what ?? "need you"}`} className="num absolute top-1 right-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-[12px] text-white">{n.count}</span>}
            </Link>
          ))
          : trainingNav.map((n) => <Link key={n.to} to={n.to} className={cn("rail-item", n.on && "is-on")}><n.icon /><span className={n.label.length > 9 ? "rail-long" : undefined}>{n.label}</span></Link>)}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass frame-top relative z-(--z-bar) flex h-16 shrink-0 items-center gap-3 px-3 pr-4">
          <SiteFilter shops={myShops} shop={shop} onShop={(id) => { setShop(id); toast(`Switched to ${SHOPS.find((s) => s.id === id)!.name}`); }} />
          {/* Mode switch: Training (every day) or Setup (the Configurator, now and then). The rail shows that mode's pages. */}
          <span className="mx-1 h-8 w-px bg-line" />
          <div role="radiogroup" aria-label="Mode" className="flex items-center gap-1 rounded-full bg-white/55 p-1 shadow-[inset_0_0_0_1px_var(--line)]">
            {([["training", "Run training", GraduationCap], ["setup", "Setup", Settings2]] as const).map(([m, label, Icon]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => go(m)} title={m === "setup" ? "Setup: make and change trainings, pathways, papers, workflows" : "Run training: batches, tests and results"}
                className={cn("relative flex h-10 items-center gap-2 rounded-full px-4 font-bold text-fg-2 transition-colors hover:text-fg [&_svg]:size-5",
                  mode === m && (m === "training" ? "bg-primary text-white shadow-card hover:text-white" : "bg-accent text-accent-ink shadow-card hover:text-accent-ink"))}>
                <Icon />{label}
                {m === "setup" && mode !== "setup" && setupCount > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[12px] text-white">{setupCount}</span>}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setPalette(true)} className="mx-auto flex h-10 w-[320px] max-w-[26vw] items-center gap-2 rounded-full bg-white/75 px-4 text-fg-3 shadow-[inset_0_0_0_1px_var(--line)] hover:bg-white">
            <Search className="size-4" /><span className="flex-1 text-left">Search</span><Kbd>Ctrl</Kbd><Kbd>K</Kbd>
          </button>
          {/* The AI on/off switch moved to the test menu (bottom corner, temporary). */}
          <Notifications />
          <Menu align="end" width={330} header={<><DisplaySize />{__LOCAL_DATA__ && <div className="px-2.5 pt-1 pb-1.5 text-[0.875em] font-bold text-fg-3">Switch user (prototype)</div>}</>}
            items={!__LOCAL_DATA__ ? [{ label: "Sign out", icon: <LogOut />, onSelect: () => void signOut() }] : PEOPLE.map((p) => ({ label: <span className="flex flex-col leading-tight"><span className="font-bold">{p.name}</span><span className="text-[0.8em] text-fg-3">{p.title}</span></span>, icon: <Avatar name={p.name} />, hint: p.id === me.id ? <Check className="size-4 text-primary-text" /> : undefined, onSelect: () => { setPerson(p.id); toast(`Signed in as ${p.name} · ${p.title}`, { tone: "info" }); } }))}
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="flex items-center gap-2 rounded-full py-1 pr-3 pl-1 hover:bg-white/60" title={!__LOCAL_DATA__ ? "Your account" : "Switch user (prototype)"}>
                <Avatar name={me.name} className="size-9 text-[12px]" />
                <span className="leading-tight"><span className="block text-[0.875em] font-bold">{me.name}</span><span className="block text-[max(12px,0.78em)] text-fg-3">{me.title}</span></span>
              </button>
            )} />
        </header>
        {/* A new "today" from the test menu draws the page again with the new date. */}
        <main id="main" tabIndex={-1} className="frame-sheet min-h-0 flex-1 overflow-hidden text-fg outline-none"><Fragment key={clockShift}>{children}</Fragment></main>
      </div>
      {asking && <StartChoice onPick={(m) => { remember(m); setAsking(false); if (m !== mode) navigate(m === "setup" ? (HOME_ON ? "/" : "/trainings") : "/training"); }} />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      {/* The test menu drives the in-browser data only (time travel, approve all): not against a server. */}
      {TEST_MENU && __LOCAL_DATA__ && <TestMenu />}
    </div>
  );
}
