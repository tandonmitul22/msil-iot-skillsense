import { assessmentOfKey } from "@/store/papers";
import AssessmentPaperPage from "./AssessmentPaperPage";
import PaperList from "./PaperList";
import PaperPage from "./PaperPage";

export default function PapersScreen({ id }: { id?: string }) {
  if (!id) return <PaperList />;
  return assessmentOfKey(id) ? <AssessmentPaperPage key={id} id={id} /> : <PaperPage key={id} id={id} />;
}
