import { Check, FilePlus2, FileWarning, Send } from "lucide-react";
import { navigate } from "@/lib/router";
import { toast, useMe } from "@/store/core";
import { peopleForRole } from "@/data/org";
import type { Assessment } from "@/store/assessments";
import { holders, useCan } from "@/store/masters";
import { useNotices, requestPaper } from "@/store/notices";
import { batchDay, currentTest, type Batch } from "@/store/evaluation";
import { assessmentPaperKey, ownerCap, ownerLabel, paperOwnersOf, usePapers } from "@/store/papers";
import type { Training } from "@/store/trainings";
import { Badge, Button } from "@/ui";

/** A training's paper (question bank or OK/NG paper) does not exist yet (25 Dec). The batch can be formed; its test
    waits. Someone who writes this kind of paper gets "Write the paper"; everyone else asks the paper's owners, who get
    a notification. The ask closes by itself when the paper is live. */
export function PaperMissing({ t, shopId, paperKey, batch, compact, b, due }: { t: Training; shopId: string; paperKey: string; batch?: string; compact?: boolean; b?: Batch; due?: string }) {
  const me = useMe();
  usePapers((s) => s.docs[paperKey]);
  const can = useCan(ownerCap(t, "first"));
  const owners = paperOwnersOf(t, shopId).filter((p) => p.id !== me.id);
  const asked = useNotices((s) => s.list.find((x) => x.kind === "paper" && x.key === paperKey));
  const names = owners.map((p) => p.name).join(", ");
  const kind = t.rules.method === "OkNg" ? "OK/NG paper" : "question paper";
  // Who needs it, who writes it, by when (28 Dec).
  const stations = b?.stationOf ? [...new Set(Object.values(b.stationOf).filter(Boolean))] : [];
  const day = due ?? (b ? batchDay(b, Math.min(currentTest(b)?.day ?? b.days, b.days)) : undefined);
  const when = day ? new Date(day).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "";
  const ownerText = can ? "You" : owners.length ? names : "nobody in this shop yet";
  const ask = () => {
    requestPaper({ shopId, key: paperKey, training: t.name, owners: owners.map((p) => p.id), by: me.name, batch });
    toast(`${names} ${owners.length === 1 ? "is" : "are"} asked to write the ${kind}`, { tone: "ok" });
  };
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-warn-ink">
      <FileWarning className="size-5 shrink-0" />
      <span className="min-w-0 flex-1">
        <b>No {kind} for {t.name} yet.</b>{" "}
        {compact ? "The test waits for it." : "You can form the batch now; its test can't start until the paper is live."}
        {!can && owners.length > 0 && <span className="block">{ownerLabel(t, "first")}: {names}</span>}
        {!can && !owners.length && <span className="block">Nobody in this shop writes {ownerLabel(t, "first").toLowerCase()} papers yet.</span>}
        <span className="mt-1 block text-[0.875em] font-semibold">{[(batch ?? b?.name) && `Needed for: batch ${batch ?? b?.name}`, stations.length > 0 && `Station${stations.length > 1 ? "s" : ""}: ${stations.join(", ")}`, `Owner: ${ownerText}`, when && `Due: ${when}`].filter(Boolean).join("  \u00B7  ")}</span>
      </span>
      {can ? <Button variant="primary" onClick={() => navigate(`/papers/${encodeURIComponent(paperKey)}`)}><FilePlus2 /> Write the paper</Button>
        : asked ? <Badge tone="ok"><Check /> Asked {names || "the owner"}</Badge>
        : owners.length > 0 && <Button variant="primary" onClick={ask}><Send /> Ask {owners.length === 1 ? owners[0].name.split(" ")[0] : "them"} to write it</Button>}
    </div>
  );
}

/** The same alert for an assessment whose paper (question bank or OK/NG sheet) is not live yet. A run cannot start without it. */
export function AssessmentPaperMissing({ a }: { a: Assessment }) {
  const me = useMe();
  const key = assessmentPaperKey(a);
  usePapers((s) => s.docs[key]);
  const can = useCan("paper.classroom");
  const owners = [...new Map(holders("paper.classroom").flatMap((r) => peopleForRole(r.id, a.shopId)).map((p) => [p.id, p])).values()].filter((p) => p.id !== me.id);
  const asked = useNotices((s) => s.list.find((x) => x.kind === "paper" && x.key === key));
  const names = owners.map((p) => p.name).join(", ");
  const kind = a.mode === "okng" ? "OK/NG sheet" : "question paper";
  const ask = () => {
    requestPaper({ shopId: a.shopId, key, training: a.name, owners: owners.map((p) => p.id), by: me.name });
    toast(`${names} ${owners.length === 1 ? "is" : "are"} asked to write the ${kind}`, { tone: "ok" });
  };
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-warn-ink">
      <FileWarning className="size-5 shrink-0" />
      <span className="min-w-0 flex-1">
        <b>No {kind} for {a.name} yet.</b> The run can't start until the paper is live.
        {!can && owners.length > 0 && <span className="block">Classroom papers: {names}</span>}
      </span>
      {can ? <Button variant="primary" onClick={() => navigate(`/papers/${encodeURIComponent(key)}`)}><FilePlus2 /> Write the paper</Button>
        : asked ? <Badge tone="ok"><Check /> Asked {names || "the owner"}</Badge>
        : owners.length > 0 && <Button variant="primary" onClick={ask}><Send /> Ask {owners.length === 1 ? owners[0].name.split(" ")[0] : "them"} to write it</Button>}
    </div>
  );
}
