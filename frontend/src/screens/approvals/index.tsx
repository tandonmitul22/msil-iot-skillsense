import { Fragment, useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, Bell, Check, CheckCheck, CircleCheck, Clock, GitFork, Inbox, MapPin, MessageSquare, Search, Undo2, UserRound, X } from "lucide-react";
import { checkBatchDeadlines, type GateGroup } from "@/store/evaluation";
import { useGates } from "@/store/gates";
import { usePathways } from "@/store/pathways";
import { Page } from "@/app/Page";
import { isApi } from "@/api/mode";
import { GROUP_TITLE, inboxPath, KIND_ICON, readNotice, useInbox, type InboxGroup, type InboxItem } from "@/app/inbox";
import { personById, PEOPLE, shopById } from "@/data/org";
import { cn } from "@/lib/cn";
import { Link, navigate } from "@/lib/router";
import { fmtAgo, fmtDate, fmtStamp } from "@/lib/util";
import { toast, useMe, useSession } from "@/store/core";
import { canAct, checkDeadlines, currentStep, KIND_LABEL, stepPerson, submitterName, useApprovals, type Part, type Request } from "@/store/approvals";
import { roleName, useMasters } from "@/store/masters";
import { trainingById } from "@/store/trainings";
import { Avatar, Badge, Button, Checkbox, EmptyState, IconTile, Input, Textarea, buttonClass } from "@/ui";
import { Dialog, Tabs } from "@/ui/overlay";
import { DiffList } from "@/ui/DiffList";

type Tab = "todo" | "sent" | "history";
const GROUPS: InboxGroup[] = ["decide", "do", "info"];
const partLink = (p: Part) => (p.kind === "training" ? `/trainings/${encodeURIComponent(p.id)}` : p.kind === "pathway" || p.kind === "pathwayDelete" ? `/pathways/${encodeURIComponent(p.id)}` : p.kind === "paper" ? `/papers/${encodeURIComponent(p.id)}`
  : p.kind === "batch" ? `/training/batch/${encodeURIComponent(p.id)}` : p.kind === "employee" ? `/training/people/${encodeURIComponent(p.id)}` : p.kind === "area" ? "/stations/stations" : p.kind === "level" ? `/training/people/${encodeURIComponent(p.id.split("|")[0])}` : `/workflows/${p.id}`);

/* Notifications (25 Dec, was Approvals): everything a person is notified about (app/inbox.tsx), in three tabs.
   To do: what waits for me, grouped by what I do with it. Requests, stage moves and notices are settled right here;
   batch results, papers, refreshers and deleted pathways open their own screen. Sent: what I asked for.
   History: closed requests, done refresher steps, papers made live, notices read. */
export default function NotificationsScreen({ id }: { id?: string }) {
  // Workflow deadlines: late steps are reminded, passed on or approved when the page is opened.
  useEffect(() => { checkDeadlines(); checkBatchDeadlines(); }, []);
  const list = useApprovals((s) => s.list);
  const { open, sent, done } = useInbox();
  const lists: Record<Tab, InboxItem[]> = { todo: open, sent, history: done };
  const tabOf = (x?: string): Tab | null => (!x ? null : x === "stages" || open.some((i) => i.id === x) ? "todo" : sent.some((i) => i.id === x) ? "sent" : done.some((i) => i.id === x) ? "history" : null);
  const [tab, setTabState] = useState<Tab>(() => tabOf(id) ?? "todo");
  // Opened from the bell or a link: show the tab that holds it (not when it moved there after being settled here).
  useEffect(() => { if (id && !lists[tab].some((i) => i.id === id)) { const t = tabOf(id); if (t) setTabState(t); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = (t: Tab) => { setTabState(t); navigate("/notifications", { replace: true }); };
  const shown = lists[tab];
  // A settled item stays open after its decision (it shows "Approved and live"), until another one is picked.
  const sel = (id === "stages" ? open.find((i) => i.kind === "stage") : id ? shown.find((i) => i.id === id) ?? [...open, ...sent, ...done].find((i) => i.id === id) : undefined) ?? (id ? undefined : shown[0]);
  const req = !sel && id ? list.find((r) => r.id === id) : undefined;
  const isOpen = !!sel && open.some((i) => i.id === sel.id);
  const row = (it: InboxItem) => {
    const I = it.icon;
    const cs = it.request && tab !== "todo" && it.request.status === "pending" ? currentStep(it.request) : undefined;
    const badge = cs ? { label: `${cs.action} · ${stepPerson(cs, it.request!.shopId)?.name ?? roleName(cs.roleId)}`, tone: "info" as const } : it.badge;
    return (
      <button key={`${it.kind}-${it.id}`} type="button" onClick={() => navigate(inboxPath(it.id), { replace: true })} className={cn("mb-1 flex w-full gap-3 rounded-[18px] px-3 py-2.5 text-left hover:bg-subtle", sel?.id === it.id && "bg-primary-soft hover:bg-primary-soft")}>
        <IconTile tone={it.tone} className="size-10"><I /></IconTile>
        <span className="min-w-0 flex-1">
          <span className="flex items-start gap-1.5"><span className="line-clamp-2 font-bold">{it.title}</span><span className="ml-auto shrink-0 pt-0.5 text-[0.8em] text-fg-3">{fmtAgo(it.at)}</span></span>
          {it.sub && <span className="block truncate text-[0.8em] text-fg-3">{it.sub}</span>}
          {badge && <span className="mt-1 flex"><Badge tone={badge.tone}>{badge.label}</Badge></span>}
        </span>
      </button>
    );
  };
  return (
    <Page fill title="Notifications" icon={<Bell />}>
      <div className="flex h-full min-h-0 gap-3">
        <div className="card-b flex w-[420px] shrink-0 flex-col overflow-hidden">
          <div className="px-3 pt-3"><Tabs value={tab} onChange={setTab} tabs={[{ value: "todo", label: "To do", count: open.length }, { value: "sent", label: "Sent" }, { value: "history", label: "History" }]} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === "todo" ? GROUPS.map((g) => { const items = open.filter((i) => i.group === g); return items.length ? (
              <section key={g} className="mb-2">
                <h3 className="px-3 pt-2 pb-1 text-[0.875em] font-bold text-fg-2">{GROUP_TITLE[g]}</h3>
                {items.map(row)}
              </section>
            ) : null; }) : shown.map(row)}
            {!shown.length && <EmptyState icon={<Inbox />} title={tab === "todo" ? "Nothing waits for you" : "Nothing here"} />}
          </div>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto">
          {sel?.request ? <Detail r={list.find((r) => r.id === sel.request!.id) ?? sel.request} />
            : sel?.gate ? <GateDetail key={sel.gate.id} g={sel.gate} />
            : sel ? <ItemDetail key={sel.id} it={sel} open={isOpen} />
            : req ? <Detail r={req} />
            : <EmptyState className="h-full" icon={<Inbox />} title={shown.length ? "Pick one" : "Nothing waits for you"} />}
        </div>
      </div>
    </Page>
  );
}

/** A notification whose work is done on another screen (or a notice to read): what it is, and one button. */
function ItemDetail({ it, open }: { it: InboxItem; open: boolean }) {
  const me = useMe();
  const I = it.icon;
  const go = () => { if (it.kind === "info") readNotice(it.id, me.id); navigate(it.to); };
  const b = it.batch, x = it.task, n = it.notice, m = it.lost;
  // The facts say it once: the grey line under the title only shows what the facts do not.
  const sub = b || x || m ? "" : n?.kind === "paper" ? n.sub ?? "" : it.sub;
  const step = b?.approvals.find((s) => s.status === "pending");
  const facts: [string, string][] = b ? [["Training", trainingById(b.trainingId)?.name ?? ""], ["Trainees", String(b.employeeIds.length)], ...(step && open ? [["Your step", `Approve as ${roleName(step.roleId)}`] as [string, string]] : [])]
    : x ? [["Refresher due", fmtDate(x.due)], ...(x.autoOn && open ? [["Formed by itself on", fmtDate(x.autoOn)] as [string, string]] : [])]
    : m ? [["People without a pathway", String(m.empIds.length)], ["In training now", String(m.inTraining)], ["Deleted by", m.by], ["Deleted on", fmtDate(m.at)]]
    : n?.kind === "paper" ? [["Asked by", n.by ?? ""], ["Asked on", fmtDate(n.at)]]
    : n ? [["Sent", fmtStamp(n.at)]] : [];
  return (
    <div className="stagger flex flex-col gap-3 pb-4">
      <section className="card-b p-5">
        <div className="flex items-start gap-3">
          <IconTile tone={it.tone} className="size-12"><I /></IconTile>
          <div className="min-w-0 flex-1"><h2 className="t-section">{it.title}</h2>{sub && <p className="text-fg-3">{sub}</p>}</div>
          {it.badge && <Badge tone={it.badge.tone}>{it.badge.label}</Badge>}
        </div>
        {facts.length > 0 && (
          <dl className="mt-4 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
            {facts.map(([k, v]) => <Fragment key={k}><dt className="text-fg-3">{k}</dt><dd className="font-semibold">{v}</dd></Fragment>)}
          </dl>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          {open ? <Button variant="primary" size="lg" onClick={go}>{it.action} <ArrowRight /></Button> : <Link to={it.to} className={buttonClass("secondary")}>Open <ArrowUpRight /></Link>}
          {open && it.kind === "info" && <Button size="lg" onClick={() => readNotice(it.id, me.id)}><Check /> Mark as read</Button>}
        </div>
      </section>
    </div>
  );
}

function Detail({ r }: { r: Request }) {
  const me = useMe();
  const [note, setNote] = useState("");
  const [back, setBack] = useState(false);
  const [comment, setComment] = useState("");
  const A = useApprovals.getState();
  const actor = canAct(r, me);
  const cs = currentStep(r);
  const who = cs ? stepPerson(cs, r.shopId) ?? PEOPLE.find((p) => p.roleIds.includes(cs.roleId)) : undefined;
  const I = KIND_ICON[r.kind];
  return (
    <div className="stagger flex flex-col gap-3 pb-4">
      <section className="card-b p-5">
        <div className="mb-4 flex items-start gap-3">
          <IconTile tone="primary" className="size-12"><I /></IconTile>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><h2 className="t-section">{r.title}</h2><Badge>{r.version}</Badge></div>
            <p className="text-fg-3">{KIND_LABEL[r.kind]} · {shopById(r.shopId).name} · {fmtStamp(r.submittedAt)} · {submitterName(r)}</p>
          </div>
          <Link to={r.link} className={buttonClass("secondary")}>Open <ArrowUpRight /></Link>
        </div>
        <ol className="flex flex-wrap items-center gap-2">
          <li className="flex items-center gap-2 rounded-full bg-ok-soft py-1 pr-3 pl-1 font-semibold text-ok"><Avatar name={submitterName(r)} /><span>Sent</span><Check className="size-4" /></li>
          {r.steps.map((s, i) => {
            const p = stepPerson(s, r.shopId);
            return (
              <li key={i} className="flex items-center gap-2">
                <span className="h-0.5 w-6 rounded-full bg-line-strong" />
                <span className={cn("flex items-center gap-2 rounded-full py-1 pr-3 pl-1 font-semibold", s.status === "pending" ? "bg-info-soft text-info" : s.status === "sent-back" ? "bg-warn-soft text-warn" : s.status === "approved" ? "bg-ok-soft text-ok" : "bg-subtle text-fg-3")}>
                  <Avatar name={p?.name ?? roleName(s.roleId)} /><span>{s.action} · {p?.name ?? roleName(s.roleId)}</span>
                  {s.status === "approved" ? <Check className="size-4" /> : s.status === "pending" ? <Clock className="size-4" /> : s.status === "sent-back" ? <Undo2 className="size-4" /> : null}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {r.parts.length > 0 && (
        <section className="card-b p-5">
          <div className="mb-2 flex items-center gap-2 font-display text-[1.125em]">{r.parts.length > 1 ? "One approval for" : "Part"} <Badge tone="accent">{r.parts.length}</Badge></div>
          <ul className="flex flex-col gap-1.5">
            {r.parts.map((p) => { const PI = KIND_ICON[p.kind]; return (
              <li key={`${p.kind}-${p.id}`}><Link to={partLink(p)} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2 hover:bg-hover">
                <PI className="size-5 text-fg-3" /><span className="flex-1 font-semibold">{p.label}</span>{p.change && <Badge tone={p.change === "Add" ? "ok" : p.change === "Close" ? "bad" : "primary"}>{p.change}</Badge>}<span className="num text-fg-3">{p.version}</span><ArrowUpRight className="size-4 text-fg-3" />
              </Link></li>
            ); })}
          </ul>
        </section>
      )}

      {r.note && <section className="card-b flex gap-3 p-4"><Avatar name={submitterName(r)} className="size-9" /><p className="text-fg-2"><b className="text-fg">{submitterName(r)}</b><br />{r.note}</p></section>}

      {r.status === "pending" && (
        <section className="card-b p-5">
          {actor ? (
            <div className="flex flex-col gap-2">
              <span className="font-display text-[1.125em]">Your decision · {cs!.action}</span>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="min-h-[56px]" />
              <div className="flex gap-2"><Button variant="primary" size="lg" onClick={() => { A.approve(r.id, note.trim() || undefined); setNote(""); }}><Check /> {cs!.action === "Approve" ? "Approve" : cs!.action === "Check" ? "Checked" : "Reviewed"}</Button><Button size="lg" onClick={() => setBack(true)}><Undo2 /> Send back</Button></div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <UserRound className="size-5 text-fg-3" />
              <span className="flex-1 text-fg-2">Waiting for <b className="text-fg">{who?.name ?? roleName(cs?.roleId)}</b> ({cs?.action.toLowerCase()} · {roleName(cs?.roleId)})</span>
              {!isApi() && who && who.id !== me.id && <Button size="sm" variant="soft" onClick={() => { useSession.getState().setPerson(who.id); toast(`Prototype: signed in as ${who.name}`, { tone: "info" }); }}>Switch to {who.name.split(" ")[0]}</Button>}
              {r.submittedBy === me.id && <Button size="sm" variant="ghost" onClick={() => A.withdraw(r.id)}><X /> Withdraw</Button>}
            </div>
          )}
        </section>
      )}
      {r.status === "approved" && <div className="flex items-center gap-2 rounded-[18px] bg-ok-soft px-4 py-3 font-semibold text-ok"><CircleCheck className="size-5" /> Approved.</div>}
      {r.status === "sent-back" && (r.submittedBy === me.id
        ? <div className="flex items-center gap-3 rounded-[18px] bg-warn-soft px-4 py-3 font-semibold text-warn"><Undo2 className="size-5" /><span className="flex-1">Returned to you. Change it and send it again.</span><Link to={r.link} className={buttonClass("primary")}>Change it <ArrowRight /></Link></div>
        : <div className="rounded-[18px] bg-warn-soft px-4 py-3 font-semibold text-warn">Returned to {submitterName(r)}. They can change it and send again.</div>)}

      <section className="card-b p-5"><div className="mb-3 font-display text-[1.125em]">Changes <span className="num text-fg-3">{r.diff.length}</span></div><DiffList rows={r.diff} /></section>

      <section className="card-b p-5">
        <div className="mb-3 flex items-center gap-2 font-display text-[1.125em]"><MessageSquare className="size-5" /> Comments</div>
        <div className="flex flex-col gap-2">
          {r.comments.map((c) => <div key={c.id} className="flex gap-3 rounded-[16px] bg-subtle p-3"><Avatar name={personById(c.by)?.name ?? c.by} /><p className="text-fg-2"><b className="text-fg">{personById(c.by)?.name ?? c.by}</b> <span className="text-fg-3">· {fmtAgo(c.at)}</span><br />{c.text}</p></div>)}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) { A.comment(r.id, comment.trim()); setComment(""); } }}>
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" className="min-h-[44px]" /><Button type="submit" disabled={!comment.trim()}>Comment</Button>
          </form>
        </div>
      </section>

      <Dialog open={back} onClose={() => setBack(false)} title="Send back" description="Say what to change." width={480} icon={<Undo2 />}
        footer={<><Button variant="ghost" onClick={() => setBack(false)}>Cancel</Button><Button variant="primary" disabled={!note.trim()} onClick={() => { A.sendBack(r.id, note.trim()); setNote(""); setBack(false); }}><Undo2 /> Send back</Button></>}>
        <Textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Q2 options are not clear" />
      </Dialog>
    </div>
  );
}

/** People waiting at one Allocation / Decision stage. Tick some (or all) and approve them in one go:
    they move to the next stage, and its trainings open for them. */
function GateDetail({ g }: { g: GateGroup }) {
  const cats = useMasters((s) => s.categories);
  const next = usePathways((s) => s.docs[g.pathwayKey]?.live?.journey.stages[g.index + 1]);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  const rows = g.people.filter((e) => `${e.name} ${e.empId}`.toLowerCase().includes(q.toLowerCase()));
  const all = rows.length > 0 && rows.every((e) => pick.includes(e.id));
  const approve = (ids: string[]) => { useGates.getState().approve(ids, g.passId, g.title); setPick([]); };
  const cat = cats.find((c) => c.id === g.categoryId);
  return (
    <div className="stagger flex flex-col gap-3 pb-4">
      <section className="card-b p-5">
        <div className="flex items-start gap-3">
          <IconTile tone="accent" className="size-12">{g.stage.type === "Allocation" ? <MapPin /> : <GitFork />}</IconTile>
          <div className="min-w-0 flex-1">
            <h2 className="t-section">{g.title}</h2>
            <p className="text-fg-3">{cat?.name ?? g.categoryId} pathway · {shopById(g.shopId).name} · Decision by {roleName(g.decider)}</p>
          </div>
          <Badge tone="primary">{g.people.length} waiting</Badge>
        </div>
        <div className="mt-3 flex items-center gap-2 font-semibold text-fg-2">
          <span className="rounded-full bg-accent-soft px-3 py-1 text-accent-ink">Stage {g.index + 1} · {g.stage.name}</span>
          <ArrowRight className="size-4 text-fg-3" />
          <span className="rounded-full bg-subtle px-3 py-1">{next ? `Stage ${g.index + 2} · ${next.name}` : "Journey complete"}</span>
        </div>
      </section>
      <section className="card-b flex flex-col gap-2 p-3">
        <div className="flex items-center gap-3 px-2 pt-1">
          <Checkbox checked={all} onChange={(v) => setPick(v ? [...new Set([...pick, ...rows.map((e) => e.id)])] : pick.filter((id) => !rows.some((e) => e.id === id)))}>Select all</Checkbox>
          <div className="relative ml-auto w-60"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID" className="rounded-full pl-9" /></div>
          <Button disabled={!pick.length} variant="primary" onClick={() => approve(pick)}><Check /> Approve {pick.length || ""}</Button>
          <Button onClick={() => approve(g.people.map((e) => e.id))}><CheckCheck /> Approve all {g.people.length}</Button>
        </div>
        <ul className="flex flex-col gap-1">
          {rows.map((e) => (
            <li key={e.id} className={cn("flex items-center gap-3 rounded-[14px] px-2 py-2 hover:bg-subtle", pick.includes(e.id) && "bg-primary-soft hover:bg-primary-soft")}>
              <Checkbox checked={pick.includes(e.id)} onChange={(v) => setPick(v ? [...pick, e.id] : pick.filter((x) => x !== e.id))} />
              <Avatar name={e.name} />
              <span className="min-w-0 flex-1"><span className="block truncate font-bold">{e.name}</span><span className="t-meta">{e.empId} · Shift {e.shift} · joined {fmtAgo(e.joined)}</span></span>
              <Button size="sm" variant="soft" onClick={() => approve([e.id])}><Check /> Approve</Button>
            </li>
          ))}
          {!rows.length && <li className="px-3 py-4 text-fg-3">No match</li>}
        </ul>
      </section>
    </div>
  );
}
