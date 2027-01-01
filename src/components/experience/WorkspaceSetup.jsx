import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Settings2 } from "lucide-react";
import { profiles, useWorkspace } from "@/lib/WorkspaceContext";
import { getSessionDisplayName } from "@/lib/LegislativeSessionContext";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { professionalViews } from "./priorities";

function SetupForm({dismiss}) {
  const {workspaces, sessions, selected, change} = useWorkspace();
  const [office, setOffice] = useState(selected.team_id || "");
  const [session, setSession] = useState(selected.session_id);
  const [profile, setProfile] = useState(selected.profile);
  const option = workspaces.find(item => item.id === office);
  const fieldClass = "mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 font-normal";
  const submit = e => {
    e.preventDefault();
    if (office && !option) return;
    dismiss();
    if (office !== (selected.team_id || "") || profile !== selected.profile || session !== selected.session_id) {
      change({p_team:office || null,p_profile:profile,p_session:session});
    }
  };
  return <form onSubmit={submit} className="grid gap-5 py-5 text-sm text-slate-900">
    <div>
      <label className="font-semibold">
        Organization or personal workspace
        <select className={fieldClass} value={office} onChange={e=>setOffice(e.target.value)}>
          <option value="">Personal</option>
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.office && w.office !== w.name ? w.office+" / " : ""}{w.name}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">
        {option ? "Your office access level is "+option.access+"." : "Only personal and public records appear here."}
      </p>
    </div>
    <fieldset>
      <legend className="mb-2 font-semibold">What do you work on?</legend>
      <div className="grid gap-2">
        {Object.entries(profiles).map(([key, label]) => <label key={key}
          className={"flex cursor-pointer items-start gap-3 rounded-lg border p-3 " +
            (profile === key ? "border-teal-600 bg-teal-50" : "border-slate-200 hover:bg-slate-50")}>
          <input type="radio" name="profile" className="mt-1 accent-teal-700" value={key}
            checked={key===profile} onChange={() => setProfile(key)}/>
          <span>
            <span className="block font-medium">{label}</span>
            <span className="block text-xs leading-relaxed text-slate-600">{professionalViews[key].description}</span>
          </span>
        </label>)}
      </div>
    </fieldset>
    <label className="font-semibold">
      Georgia General Assembly
      <select className={fieldClass} value={session} onChange={e=>setSession(Number(e.target.value))}>
        {sessions.map(s => <option key={s.session_id} value={s.session_id}>
          {getSessionDisplayName(s)}{s.bill_count != null ? " · "+Number(s.bill_count).toLocaleString("en-US")+" archived bills" : ""}
        </option>)}
      </select>
    </label>
    <Button type="submit" className="h-10 bg-teal-700 hover:bg-teal-800" disabled={Boolean(office && !option)}>Save workspace setup</Button>
  </form>;
}

export default function WorkspaceSetup() {
  const [open, setOpen] = useState(false);
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild>
      <Button variant="outline" className="rounded-lg border-slate-300 bg-white shadow-none">
        <Settings2 size={16} />Workspace setup
      </Button>
    </SheetTrigger>
    <SheetContent className="w-full overflow-auto sm:max-w-[440px]">
      <SheetTitle>Set up your workspace</SheetTitle>
      <SheetDescription className="mt-1">Choose what appears first on Home. Your membership determines access.</SheetDescription>
      <SetupForm dismiss={() => setOpen(false)} />
      <section className="border-t border-slate-200 pt-5 text-sm">
        <h3 className="mb-1 font-semibold">More options for the saved workspace</h3>
        {[
          ["Team","Create or join a team"],
          ["Preferences","Choose topics and priorities"],
          ["Automations","Set up optional workflows"],
        ].map(([path,label]) => <Link className="flex items-center justify-between py-2 font-medium text-teal-700 hover:underline"
          key={path} to={"/"+path}>{label}<ArrowRight size={14} /></Link>)}
      </section>
    </SheetContent>
  </Sheet>;
}
