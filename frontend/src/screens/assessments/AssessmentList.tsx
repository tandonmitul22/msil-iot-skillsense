import { useState } from "react";
import { Plus } from "lucide-react";
import { Page } from "@/app/Page";
import { Link } from "@/lib/router";
import { useShop } from "@/store/core";
import { useAssessmentList } from "@/store/assessments";
import { repeatLabel } from "@/store/trainings";
import { stateBadge } from "@/store/versioned";
import { Badge, Button, EmptyState } from "@/ui";
import { AddAssessment } from "./AddAssessment";

/* Setup mode: the assessments of the shop. One row each; the row opens the set-up. */
export default function AssessmentList({ id }: { id?: string }) {
  const shop = useShop();
  const rows = useAssessmentList(shop.id);
  const [adding, setAdding] = useState(false);
  const add = () => setAdding(true);
  if (id) return <Setup id={id} />;
  return (
    <Page title="Assessments" actions={<Button variant="primary" onClick={add}><Plus /> Add assessment</Button>}>
      {rows.length === 0 ? <EmptyState title="No assessments yet" action={<Button variant="primary" onClick={add}><Plus /> Add assessment</Button>} /> : (
        <div className="card-b divide-y divide-line">
          {rows.map(({ id: rid, doc, a }) => {
            const b = stateBadge(doc);
            return (
              <Link key={rid} to={`/assessments/${encodeURIComponent(rid)}`} className="flex items-center gap-4 px-5 py-4 hover:bg-hover">
                <div className="min-w-0 flex-1"><div className="t-title truncate">{a.name || "New assessment"}</div><div className="t-meta">{a.groups.length} groups · {a.subtopics.length} sub-topics · {repeatLabel({ freq: a.freq, count: a.count })}{a.stationSpecific ? " · Station specific" : ""}</div></div>
                {!!doc.requestId || !!doc.draft ? <Badge tone={b.tone}>{b.label}</Badge> : null}
              </Link>
            );
          })}
        </div>
      )}
      {adding && <AddAssessment shopId={shop.id} onClose={() => setAdding(false)} />}
    </Page>
  );
}

import AssessmentSetup from "./AssessmentSetup";
const Setup = ({ id }: { id: string }) => <AssessmentSetup id={decodeURIComponent(id)} />;
