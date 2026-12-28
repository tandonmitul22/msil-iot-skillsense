import { HOME_ON } from "@/app/flags";
// Registers the "Deleting a pathway" approval handler at start, so an approval works from any screen.
import "@/store/pathwayDelete";
import { Suspense, lazy, useEffect } from "react";
import { Shell } from "@/app/Shell";
import { navigate, useSegments } from "@/lib/router";
import { useApplyScale } from "@/lib/scale";
import { Toaster } from "@/ui/overlay";
import { PageSkeleton, SkeletonGate, type SkeletonKind } from "@/ui/Skeleton";
import Home from "@/screens/home/Home";
import TrainingsScreen from "@/screens/trainings";
import PathwaysScreen from "@/screens/pathways";
// Loaded when first opened: Workflows carries the flow-chart library, Papers the question editor.
const PapersScreen = lazy(() => import("@/screens/papers"));
const WorkflowsScreen = lazy(() => import("@/screens/workflows"));
import NotificationsScreen from "@/screens/approvals";
import MastersScreen from "@/screens/masters";
import TrainingScreen from "@/screens/training";
import AssessmentList from "@/screens/assessments/AssessmentList";
import StationsScreen from "@/screens/stations";
import PhoneTest from "@/screens/training/PhoneTest";

/** Old links from the Graphite build point to the new tabs. */
const MOVED: Record<string, string> = { catalogue: "/trainings", matrix: "/pathways", content: "/papers" };

/** Which skeleton fits a page: tables for the Training tab, lists for the Setup lists, two columns for details. */
const skeletonFor = (seg: string[]): SkeletonKind => (!seg[0] ? "home" : seg[0] === "training" ? (seg[1] === "batch" || seg[1] === "people" ? "detail" : "table") : seg[1] ? "detail" : "list");

function Routes() {
  const seg = useSegments();
  // One skeleton per kind of page (a list, any batch, any detail), so moving between items does not flash it.
  const kindKey = `${seg[0] ?? ""}|${seg[0] === "training" ? seg[1] ?? "" : seg[1] ? "detail" : ""}`;
  return <SkeletonGate path={kindKey} kind={skeletonFor(seg)}><Suspense fallback={<PageSkeleton kind={skeletonFor(seg)} />}><Screen seg={seg} /></Suspense></SkeletonGate>;
}

const KNOWN = ["stations", "trainings", "pathways", "assessments", "papers", "workflows", "approvals", "notifications", "masters", "training"];
function Screen({ seg }: { seg: string[] }) {
  // Home is hidden for now: "/" (and any unknown address) opens Trainings instead.
  useEffect(() => { if (MOVED[seg[0]]) navigate(MOVED[seg[0]], { replace: true }); else if (seg[0] === "assessments" && !seg[1]) navigate("/trainings", { replace: true }); else if (!HOME_ON && !KNOWN.includes(seg[0])) navigate("/trainings", { replace: true }); }, [seg]);
  switch (seg[0]) {
    case "trainings": return <TrainingsScreen id={seg[1]} />;
    case "pathways": return <PathwaysScreen id={seg[1]} />;
    case "assessments": return <AssessmentList id={seg[1]} />;
    case "papers": return <PapersScreen id={seg[1]} />;
    case "workflows": return <WorkflowsScreen id={seg[1]} />;
    case "approvals": // old links (/approvals/<id>) open the same page
    case "notifications": return <NotificationsScreen id={seg[1]} />;
    case "stations": return <StationsScreen tab={seg[1]} />;
    case "masters": return <MastersScreen tab={seg[1]} />;
    case "training": return <TrainingScreen seg={seg} />;
    default: return HOME_ON ? <Home /> : <TrainingsScreen />;
  }
}

export default function App() {
  useApplyScale(true);
  const seg = useSegments();
  // The phone test page (the QR code opens it) has no menu: just the test.
  if (seg[0] === "test") return <div id="app-root" data-theme="skillsense" className="contents"><PhoneTest code={seg[1] ?? ""} /><Toaster /></div>;
  return (
    <div id="app-root" data-theme="skillsense" className="contents">
      <Shell><Routes /></Shell>
      <Toaster />
    </div>
  );
}
