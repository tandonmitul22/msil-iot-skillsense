import BatchPage from "./BatchPage";
import { BatchMonitor, RunMonitor } from "./TestMonitor";
import Evaluator from "./Evaluator";
import NewBatch from "./NewBatch";
import Overview from "./Overview";
import Slides from "./Slides";
import Directory from "../people/Directory";
import AssessmentGrid from "../assessments/AssessmentGrid";
/** Training tab: Evaluator (batches, one training each → teach / test / evaluate / approve), Overview, Employees. */
export default function TrainingScreen({ seg }: { seg: string[] }) {
  switch (seg[1]) {
    case "new": return <NewBatch />;
    case "batch": return <BatchPage id={decodeURIComponent(seg[2] ?? "")} />;
    case "assessments": return <Evaluator />; // old link: the runs are on the Evaluator now
    case "monitor": return seg[2] === "run" ? <RunMonitor id={decodeURIComponent(seg[3] ?? "")} /> : <BatchMonitor id={decodeURIComponent(seg[3] ?? "")} />;
    case "assessment": return <AssessmentGrid id={decodeURIComponent(seg[2] ?? "")} />;
    case "overview": return <Overview />;
    case "slides": return <Slides />;
    case "people": return <Directory id={seg[2] ? decodeURIComponent(seg[2]) : undefined} />;
    default: return <Evaluator />;
  }
}