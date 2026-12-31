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
const AdminApp = lazy(() => import("@/screens/admin"));
import NotificationsScreen from "@/screens/approvals";
import MastersScreen from "@/screens/masters";
import TrainingScreen from "@/screens/training";
import AssessmentList from "@/screens/assessments/AssessmentList";
import StationsScreen from "@/screens/stations";
import PhoneTest from "@/screens/training/PhoneTest";
import { isTraineeMe, resumeSession, useAuth } from "@/api/auth";
import { isApi } from "@/api/mode";
import { loadAll, setNotifier, useRemote, type SliceName } from "@/api/remote";
import { signOut } from "@/api/auth";
import { useSession } from "@/store/core";
import { Button } from "@/ui";
import { Logo } from "@/ui/Logo";
import { Login } from "@/app/Login";
import { RemoteGate } from "@/app/RemoteGate";
import { toast } from "@/store/core";

// api mode: a write that fails shows the server's problem text as a toast.
setNotifier((text, tone) => toast(text, { tone }));

/** Old links from the Graphite build point to the new tabs. */
const MOVED: Record<string, string> = { catalogue: "/trainings", matrix: "/pathways", content: "/papers" };

/** Which skeleton fits a page: tables for the Training tab, lists for the Setup lists, two columns for details. */
const skeletonFor = (seg: string[]): SkeletonKind => (!seg[0] ? "home" : seg[0] === "training" ? (seg[1] === "batch" || seg[1] === "people" ? "detail" : "table") : seg[1] ? "detail" : "list");

/** The lists each page reads (api mode): it shows a skeleton until they load, or the error and a retry. */
const SLICES: Record<string, SliceName[]> = {
  trainings: ["trainings", "masters", "workflows"],
  pathways: ["pathways", "trainings", "pathwayGroups"],
  assessments: ["assessments", "papers"],
  papers: ["papers", "trainings", "assessments"],
  workflows: ["workflows", "trainings"],
  approvals: ["approvals", "notices"],
  notifications: ["approvals", "notices"],
  stations: ["stations", "people", "masters"],
  masters: ["masters"],
  training: ["evaluation", "people", "trainings", "papers"],
};
const slicesFor = (seg: string[]): SliceName[] => ["org", ...(SLICES[seg[0]] ?? ["trainings"])];

function Routes() {
  const seg = useSegments();
  // One skeleton per kind of page (a list, any batch, any detail), so moving between items does not flash it.
  const kindKey = `${seg[0] ?? ""}|${seg[0] === "training" ? seg[1] ?? "" : seg[1] ? "detail" : ""}`;
  return <SkeletonGate path={kindKey} kind={skeletonFor(seg)}><Suspense fallback={<PageSkeleton kind={skeletonFor(seg)} />}><RemoteGate slices={slicesFor(seg)} kind={skeletonFor(seg)}><Screen seg={seg} /></RemoteGate></Suspense></SkeletonGate>;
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
  // Developer admin page (api mode): its own sign-in, not linked from the app.
  if (isApi() && seg[0] === "admin") return <div id="app-root" data-theme="skillsense" className="contents"><Suspense fallback={<PageSkeleton kind="list" />}><AdminApp /></Suspense></div>;
  return <StaffApp seg={seg} />;
}

function StaffApp({ seg }: { seg: string[] }) {
  const auth = useAuth((s) => s.status);
  const org = useRemote((s) => s.slices.org?.state);
  const shopId = useSession((s) => s.shopId);
  // api mode: renew the session from the stored refresh token, then load every list once signed in.
  const trainee = useAuth((s) => isTraineeMe(s.me));
  useEffect(() => { void resumeSession(); }, []);
  // A trainee token reads only its test: no staff lists are loaded (they would all answer 403).
  useEffect(() => { if (isApi() && auth === "signed-in" && !trainee) void loadAll(); }, [auth, trainee]);
  // The phone test page (the QR code opens it) has no menu and its own Employee ID step: shown signed in or not.
  if (seg[0] === "test") return <div id="app-root" data-theme="skillsense" className="contents"><PhoneTest code={seg[1] ?? ""} /><Toaster /></div>;
  if (auth === "checking") return <div id="app-root" data-theme="skillsense" className="contents"><PageSkeleton kind="home" /></div>;
  if (auth === "signed-out") return <div id="app-root" data-theme="skillsense" className="contents"><Login /><Toaster /></div>;
  if (isApi() && trainee) return <StartNotice title="Open the test link from the QR code" />;
  // api mode: the menu reads the current shop and person, so wait for the org load before drawing it.
  if (isApi() && org !== "ready") {
    if (org !== "error") return <div id="app-root" data-theme="skillsense" className="contents"><PageSkeleton kind="home" /></div>;
    return <StartNotice title="Could not load your plant" text="The server did not answer. Check the connection and try again." retry />;
  }
  if (isApi() && !shopId) return <StartNotice title="No shop for your login yet" text="Ask the admin to give your login a role in a shop. Then sign in again." />;
  return (
    <div id="app-root" data-theme="skillsense" className="contents">
      <Shell><Routes /></Shell>
      <Toaster />
    </div>
  );
}

/** api mode: shown instead of the app when the org load failed or the login has no shop. */
function StartNotice({ title, text, retry }: { title: string; text?: string; retry?: boolean }) {
  return (
    <div id="app-root" data-theme="skillsense" className="contents">
      <main id="main" className="app-wash grid min-h-screen place-items-center p-6 text-fg">
        <div className="card-b flex w-full max-w-[420px] flex-col gap-4 p-8">
          <Logo />
          <h1 className="text-[1.5em] font-extrabold">{title}</h1>
          {text && <p className="text-fg-2">{text}</p>}
          <div className="flex gap-2">
            {retry && <Button variant="primary" onClick={() => void loadAll()}>Try again</Button>}
            <Button onClick={() => void signOut()}>Sign out</Button>
          </div>
        </div>
      </main>
      <Toaster />
    </div>
  );
}
