import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronRight, FileText, GitBranch, Inbox, Layers, PartyPopper, Plus, RefreshCw, Route, Sparkles, Undo2, Users } from "lucide-react";
import { useMyPaperTodo } from "@/app/Shell";
import { cn } from "@/lib/cn";
import { Link, navigate } from "@/lib/router";
import { fmtAgo } from "@/lib/util";
import { useActivity, useAi, useMe, useShop } from "@/store/core";
import { currentStep, stepPerson, submitterName, useApprovals, useWaitingForMe } from "@/store/approvals";
import { useCan, useMasters } from "@/store/masters";
import { pathwayTitle, usePapers } from "@/store/papers";
import { pathwayIssues, usePathways, usePathwaySummaries } from "@/store/pathways";
import { changeKind, useShopDocs, useSuggestions } from "@/store/trainings";
import { docState } from "@/store/versioned";
import { useWorkflowSummaries } from "@/store/workflows";
import { Avatar, Badge, Button } from "@/ui";
import { HeadBar } from "@/ui/b";

/* Home (Setup) = a guide: the most used actions as big buttons, the setup path, and a short to-do list.
   It changes with the person signed in: each row only shows if their role may act on it. */

const hello = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Todo = { id: string; icon: ReactNode; title: ReactNode; detail?: ReactNode; quote?: string; action: string; to: string };

const TodoIcon = ({ bg, fg, children }: { bg: string; fg: string; children: ReactNode }) => (
  <span className="grid size-11 shrink-0 place-items-center rounded-[14px]" style={{ background: bg, color: fg }}>{children}</span>
);

function useTodos(): Todo[] {
  const shop = useShop();
  const me = useMe();
  const canTrainings = useCan("trainings");
  const canPathway = useCan("pathway");
  const canWorkflows = useCan("workflows");
  const requests = useApprovals((s) => s.list);
  const waiting = useWaitingForMe();
  const trainingDocs = useShopDocs(shop.id);
  const pathwayDocs = usePathways((s) => s.docs);
  const paperDocs = usePapers((s) => s.docs);
  const stations = useMasters((s) => s.stations);
  const workflows = useWorkflowSummaries();
  const myPapers = useMyPaperTodo();

  return useMemo(() => {
    const out: Todo[] = [];

    // 1. My changes that came back.
    requests.filter((r) => r.shopId === shop.id && r.submittedBy === me.id && r.status === "sent-back").forEach((r) => {
      const s = r.steps.find((x) => x.status === "sent-back");
      const by = s ? stepPerson(s, r.shopId)?.name ?? "A reviewer" : "A reviewer";
      out.push({
        id: `back-${r.id}`, icon: <TodoIcon bg="var(--warn-soft)" fg="var(--warn)"><Undo2 className="size-6" /></TodoIcon>,
        title: <><b>{by}</b> sent back <b>{r.title}</b></>, quote: s?.note, detail: "Change it and send it again.", action: "Fix and resend", to: r.link,
      });
    });

    // 2. Requests waiting for my decision.
    waiting.forEach((r) => {
      const s = currentStep(r);
      const verb = s?.action === "Approve" ? "approve" : s?.action === "Check" ? "check" : "review";
      out.push({
        id: `wait-${r.id}`, icon: <Avatar name={submitterName(r)} className="size-11 text-[0.875em]" />,
        title: <><b>{submitterName(r)}</b> asks you to {verb} <b>{r.title}</b></>,
        quote: r.note || undefined, detail: r.parts.length > 1 ? `${r.parts.length} parts in one request: ${r.parts.map((p) => p.label).join(", ")}` : undefined,
        action: s?.action ?? "Review", to: `/approvals/${r.id}`,
      });
    });

    // 3. Station work instructions changed after the checklist was written.
    const wis = myPapers.filter((p) => p.status === "wis");
    [...new Set(wis.map((p) => p.station!))].forEach((code) => {
      const rows = wis.filter((p) => p.station === code);
      const st = stations.find((s) => s.code === code);
      const oldRev = paperDocs[rows[0].key]?.live?.checklist?.wisRev;
      out.push({
        id: `wis-${code}`, icon: <TodoIcon bg="var(--lane-d-soft)" fg="var(--lane-d)"><RefreshCw className="size-6" /></TodoIcon>,
        title: <>Work instruction at <b>{code}{st ? ` ${st.name}` : ""}</b> changed{st ? ` to Rev ${st.wisRev}` : ""}</>,
        detail: `${plural(rows.length, "checklist")} still follow${rows.length === 1 ? "s" : ""} ${oldRev ? `Rev ${oldRev}` : "the old one"}: ${[...new Set(rows.map((p) => `${p.training.name} in ${pathwayTitle(p.scope)}`))].join(", ")}`,
        action: "Update checklists", to: `/papers/${encodeURIComponent(rows[0].key)}`,
      });
    });

    // 4. Training changes not sent yet.
    if (canTrainings) trainingDocs.filter(([, d]) => docState(d) === "draft").forEach(([id, d]) => {
      const k = changeKind(d);
      const name = d.draft!.name;
      out.push({
        id: `tr-${id}`, icon: <TodoIcon bg="var(--primary-soft)" fg="var(--primary-text)"><Layers className="size-6" /></TodoIcon>,
        title: k === "Add" ? <>New training <b>{name}</b> is not sent yet</> : k === "Close" ? <>Closing <b>{name}</b> is not sent yet</> : <>Your changes to <b>{name}</b> are not sent yet</>,
        detail: k === "Add" && d.draft!.sourceDetail ? `Copied from ${d.draft!.sourceDetail}. Check it and send it for approval.` : "Check it and send it for approval.",
        action: "Open", to: `/trainings/${encodeURIComponent(id)}`,
      });
    });

    // 5. Pathway drafts.
    if (canPathway) Object.entries(pathwayDocs).forEach(([key, d]) => {
      const w = d.draft ?? d.live;
      if (!w || w.scope.shopId !== shop.id || docState(d) !== "draft") return;
      const block = pathwayIssues(w).filter((i) => i.block);
      out.push({
        id: `pw-${key}`, icon: <TodoIcon bg="var(--lane-c-soft)" fg="var(--lane-c)"><Route className="size-6" /></TodoIcon>,
        title: <>Pathway <b>{pathwayTitle(w.scope)}</b> is {d.live ? "changed but not sent" : "a draft"}</>,
        detail: block.length ? `${plural(block.length, "thing")} to finish first. Next: ${block[0].msg}` : "Ready to send for approval.",
        action: "Continue", to: `/pathways/${encodeURIComponent(key)}${block.length ? `?step=${block[0].step}` : ""}`,
      });
    });

    // 6. Workflow drafts.
    if (canWorkflows) workflows.filter((w) => w.state === "draft").forEach((w) => out.push({
      id: `wf-${w.id}`, icon: <TodoIcon bg="var(--ai-soft)" fg="var(--ai)"><GitBranch className="size-6" /></TodoIcon>,
      title: <>Workflow <b>{w.name}</b> is not sent yet</>, detail: w.issues ? `${plural(w.issues, "thing")} to fix first.` : "Ready to send for approval.", action: "Open", to: `/workflows/${w.id}`,
    }));

    // 7. Papers I own that still need writing.
    const todo = myPapers.filter((p) => p.status !== "wis");
    if (todo.length) {
      const n = (s: string) => todo.filter((p) => p.status === s).length;
      const kinds = [[n("changes"), "sent back"], [n("draft"), "started"], [n("copy"), "can start from a copy"], [n("missing"), "start from blank"]] as const;
      const byTraining = [...new Set(todo.map((p) => p.training.name))].map((t) => `${t} (${todo.filter((p) => p.training.name === t).length})`);
      out.push({
        id: "papers", icon: <TodoIcon bg="var(--bad-soft)" fg="var(--bad)"><FileText className="size-6" /></TodoIcon>,
        title: <><b>{plural(todo.length, "question paper")}</b> to write</>,
        detail: <span className="flex flex-col gap-1.5">
          <span>{byTraining.join(" · ")}</span>
          <span className="flex flex-wrap gap-1.5">{kinds.filter(([c]) => c).map(([c, l]) => <Badge key={l} tone={l === "sent back" ? "warn" : l === "start from blank" ? "bad" : l === "started" ? "neutral" : "accent"}>{c} {l}</Badge>)}</span>
        </span>,
        action: "Start writing", to: "/papers?todo=1",
      });
    }
    return out;
  }, [requests, waiting, myPapers, stations, paperDocs, trainingDocs, pathwayDocs, workflows, canTrainings, canPathway, canWorkflows, shop.id, me.id]);
}


/* ---------- Home: a guide ----------
   First "What do you want to do?" (the things people do most, as big buttons), then the shop's setup path
   (Trainings → Pathways → Papers → Send, with the next step lit), and a short to-do list on the side. */
type Action = { id: string; icon: ReactNode; bg: string; fg: string; title: string; hint: string; to: string; badge?: number };

function ActionTile({ a }: { a: Action }) {
  return (
    <Link to={a.to} className="group press-flat relative flex items-start gap-3 rounded-[20px] bg-surface p-4 shadow-card transition-shadow hover:shadow-pop">
      <span className="grid size-12 shrink-0 place-items-center rounded-[16px] [&_svg]:size-6" style={{ background: a.bg, color: a.fg }}>{a.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-display text-[1.125em]">{a.title}{!!a.badge && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[12px] text-white">{a.badge}</span>}</span>
        <span className="mt-0.5 block text-[0.875em] leading-snug text-fg-2">{a.hint}</span>
      </span>
      <ChevronRight className="mt-1 size-5 shrink-0 text-fg-3 transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

type PathStep = { n: number; title: string; note: string; done: boolean; to: string; action: string };

export default function Home() {
  const shop = useShop();
  const me = useMe();
  const ai = useAi();
  const canTrainings = useCan("trainings");
  const canPathway = useCan("pathway");
  const canMasters = useCan("masters");
  const canWorkflows = useCan("workflows");
  const cats = useMasters((s) => s.categories);
  const trainingDocs = useShopDocs(shop.id);
  const pathways = usePathwaySummaries(shop.id);
  const sugs = useSuggestions(shop.id, ai);
  const myPapers = useMyPaperTodo();
  const activityAll = useActivity((s) => s.list);
  const activity = useMemo(() => activityAll.filter((a) => a.shopId === shop.id).slice(0, 4), [activityAll, shop.id]);
  const todos = useTodos();
  const [more, setMore] = useState(false);

  // Where the shop's setup stands, as four steps in the order people do them.
  const path = useMemo<PathStep[]>(() => {
    const t = trainingDocs.filter(([, d]) => !(docState(d) === "live" && d.live?.closed)).map(([, d]) => docState(d) as string);
    const tLive = t.filter((s) => s === "live").length, tUnsent = t.filter((s) => s === "draft" || s === "changes").length;
    const withLive = cats.filter((c) => pathways.some((p) => p.scope.categoryId === c.id && p.version > 0)).length;
    const pUnsent = pathways.filter((p) => ["draft", "changes", "new"].includes(p.state as string)).length;
    const toWrite = myPapers.length; // only papers this person owns, as on the Papers page
    const unsent = tUnsent + pUnsent;
    const review = t.filter((s) => s === "review").length + pathways.filter((p) => p.state === "review").length;
    return [
      { n: 1, title: "Trainings", note: `${tLive} live${tUnsent ? ` · ${tUnsent} not sent` : ""}`, done: tLive > 0 && !tUnsent, to: "/trainings", action: "Open trainings" },
      { n: 2, title: "Pathways", note: `${withLive} of ${cats.length} categories live`, done: withLive === cats.length && !pUnsent, to: withLive < cats.length ? "/pathways?new=1" : "/pathways", action: withLive < cats.length ? "Set up a pathway" : "Open pathways" },
      { n: 3, title: "Question papers", note: toWrite ? `${toWrite} to write or update` : "All written", done: !toWrite, to: "/papers?todo=1", action: "Write papers" },
      { n: 4, title: "Send for approval", note: unsent ? `${unsent} not sent yet` : review ? `${review} waiting for approval` : "Nothing to send", done: !unsent, to: tUnsent ? "/trainings" : "/pathways", action: "Send changes" },
    ];
  }, [trainingDocs, pathways, myPapers, cats]);
  const next = path.find((s) => !s.done);

  const actions: Action[] = [
    canTrainings && { id: "add", icon: <Plus />, bg: "var(--primary)", fg: "#fff", title: "Add a training", hint: "A new course for this shop, with its slides and pass rules", to: "/trainings?add=1" },
    canTrainings && { id: "edit", icon: <Layers />, bg: "var(--primary-soft)", fg: "var(--primary-text)", title: "Change a training", hint: "Edit topics, slides or rules, or close one", to: "/trainings" },
    canPathway && { id: "pw", icon: <Route />, bg: "var(--lane-c-soft)", fg: "var(--lane-c-ink)", title: "Set up a pathway", hint: "Which trainings each employee category does, and when", to: "/pathways" },
    (canTrainings || myPapers.length > 0) && { id: "paper", icon: <FileText />, bg: "var(--bad-soft)", fg: "var(--bad-ink)", title: "Write question papers", hint: "Questions and checklists for each training", to: "/papers?todo=1", badge: myPapers.length },
    canTrainings && sugs.length > 0 && { id: "ideas", icon: <Sparkles />, bg: "var(--ai-soft)", fg: "var(--ai-ink)", title: "Ideas from other shops", hint: "Trainings other shops run that you don't", to: "/trainings?ideas=1", badge: sugs.length },
    canMasters && { id: "cat", icon: <Users />, bg: "var(--accent-soft)", fg: "var(--accent-ink)", title: "Employee categories", hint: "Add a category like FTE or Supervisor", to: "/masters/categories" },
    canWorkflows && { id: "wf", icon: <GitBranch />, bg: "var(--lane-d-soft)", fg: "var(--lane-d-ink)", title: "Approval chains", hint: "Who checks and approves changes and results", to: "/workflows" },
    { id: "appr", icon: <Inbox />, bg: "var(--subtle)", fg: "var(--fg-2)", title: "Notifications", hint: "Everything waiting for you, and its history", to: "/notifications" },
  ].filter(Boolean) as Action[];

  const shown = more ? todos : todos.slice(0, 4);
  return (
    <div data-scroll-root className="h-full overflow-y-auto px-4 pb-6">
      <div className="grid w-full grid-cols-[minmax(0,1fr)_380px] items-start gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <section className="card-b flex items-center gap-4 px-5 py-4">
            <Avatar name={me.name} className="size-12 text-[16px]" />
            <div className="min-w-0 flex-1">
              <h1 className="t-page">{hello()}, {me.name.split(" ")[0]}</h1>
              <p className="mt-0.5 text-[1em] text-fg-2">What do you want to do in {shop.name} today?</p>
            </div>
          </section>

          {(canTrainings || canPathway) && (
            <section className="card-b px-5 py-4">
              <div className="mb-3 flex items-center gap-2"><h2 className="t-section flex-1">Your shop's setup</h2>{next ? <span className="t-meta">Next: <b className="text-fg">{next.title}</b></span> : <Badge tone="ok"><Check />All set</Badge>}</div>
              <ol className="grid grid-cols-4 gap-2">
                {path.map((s) => {
                  const isNext = s === next;
                  return (
                    <li key={s.n} className={cn("relative flex flex-col gap-2 rounded-[18px] p-3", isNext ? "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]" : "bg-subtle")}>
                      <span className="flex items-center gap-2">
                        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-[0.875em] font-extrabold", s.done ? "bg-ok text-white" : isNext ? "bg-primary text-white" : "bg-line-strong text-white")}>{s.done ? <Check className="size-4" strokeWidth={3} /> : s.n}</span>
                        <span className="truncate font-display">{s.title}</span>
                      </span>
                      <span className="t-meta">{s.note}</span>
                      {isNext && <Button size="sm" variant="primary" className="self-start" onClick={() => navigate(s.to)}>{s.action} <ChevronRight /></Button>}
                      {!isNext && <Link to={s.to} className="text-[0.875em] font-semibold text-primary-text hover:underline">Open</Link>}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <section>
            <h2 className="t-section mb-2 px-1">What do you want to do?</h2>
            <div className="stagger grid grid-cols-2 gap-3">{actions.map((a) => <ActionTile key={a.id} a={a} />)}</div>
          </section>
        </div>

        <aside className="sticky top-0 flex flex-col gap-3">
          <section className="card-b overflow-hidden">
            <HeadBar tone="primary"><h2 className="t-sub flex-1">Your to-do</h2>{todos.length > 0 && <span className="num grid h-6 min-w-6 place-items-center rounded-full bg-primary px-2 text-[12px] text-white">{todos.length}</span>}</HeadBar>
            {todos.length ? (
              <ul className="stagger flex flex-col p-2">
                {shown.map((t, i) => (
                  <li key={t.id} className={cn("flex items-start gap-2.5 rounded-[14px] px-2 py-2.5 hover:bg-subtle", i > 0 && "border-t border-line")}>
                    <span className="shrink-0 [&>*]:!size-9 [&>*]:!rounded-[12px] [&_svg]:!size-5">{t.icon}</span>
                    <span className="min-w-0 flex-1 text-[1em] leading-snug [&_b]:font-bold"><span className="line-clamp-2">{t.title}</span></span>
                    <Button size="sm" variant={i === 0 ? "soft" : "secondary"} onClick={() => navigate(t.to)}>{t.action}</Button>
                  </li>
                ))}
                {todos.length > 4 && <li><button type="button" onClick={() => setMore((m) => !m)} className="w-full rounded-[12px] px-2 py-2 text-left text-[0.875em] font-semibold text-primary-text hover:bg-subtle">{more ? "Show less" : `Show ${todos.length - 4} more`}</button></li>}
              </ul>
            ) : (
              <p className="flex items-center gap-3 px-4 py-4 text-fg-2"><PartyPopper className="size-5 text-ok" />All done for now.</p>
            )}
          </section>

          <section className="card-b overflow-hidden">
            <HeadBar tone="lane-c"><h2 className="t-sub">Recent changes</h2></HeadBar>
            <ul className="flex flex-col p-2">
              {activity.map((a) => (
                <li key={a.id}><Link to={a.to ?? "/"} className="flex items-center gap-2.5 rounded-[12px] px-2 py-1.5 hover:bg-subtle">
                  <Avatar name={a.by} className="size-7 text-[12px]" />
                  <span className="min-w-0 flex-1 truncate text-[0.875em]"><b>{a.by}</b> {a.verb} {a.what}</span>
                  <span className="shrink-0 text-[0.8em] text-fg-3">{fmtAgo(a.at)}</span>
                </Link></li>
              ))}
              {!activity.length && <li className="px-2 py-2 text-fg-3">No changes yet.</li>}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
