import { Link, useSearchParams } from "react-router-dom";
import { Library, Sparkles } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { linkClass } from "@/lib/legivo";
import LegivoPanel from "@/components/legivo/LegivoPanel";

export default function Legivo(){
  const [params]=useSearchParams();
  const {selected}=useWorkspace();
  const arg=(key,max)=>params.get(key)?.trim().slice(0,max)||"";
  const session=params.get("sessionId")||params.get("session");
  const mismatch=(params.has("state")&&params.get("state")!==selected.state)||
    (session&&Number(session)!==Number(selected.session_id));
  return <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-7 sm:py-9">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-slate-900">
        <Sparkles size={24} className="text-teal-700" aria-hidden="true"/>Legivo
      </h1>
      <Link to="/Knowledge" className={linkClass}><Library size={16}/>Knowledge library</Link>
    </header>
    {mismatch?<p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
      This link belongs to another jurisdiction or session. Select its Georgia session above or <Link to="/Legivo" className="underline">start fresh</Link>.
    </p>:<LegivoPanel key={params.toString()} full bill={arg("bill",24)} version={arg("version",120)}
      video={arg("video",15)} meeting={arg("meeting",200)||arg("meetingId",200)} q={arg("q",1800)} from={arg("from",60)} intent={arg("intent",24)}/>}
  </div>;
}
