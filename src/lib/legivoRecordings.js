import { api } from "@/api/apiClient";
import { currentScope, supabase } from "./supabase";
import { providerRequest } from "./provider";
import { meetingPassages, transcriptExtracts } from "./legivoTasks";

export async function listRecordings(selected,saved){
  const key=currentScope();
  if(!saved){
    const response=await providerRequest("georgia",{operation:"listRecordings",params:{sessionId:selected.session_id,state:selected.state}});
    const body=await response.json();
    if(!key||key!==currentScope()||Number(body.session_id)!==Number(selected.session_id)||!Array.isArray(body.recordings))
      throw Error("Session changed.");
    return body.recordings;
  }
  // The picker needs only titles and dates. RLS controls which captures are visible.
  const {data,error}=await supabase.from("meeting_transcripts").select("id,title,start_time,meeting_id,visibility,team_id")
    .eq("state",selected.state).eq("session_id",selected.session_id).order("start_time",{ascending:false}).limit(500);
  if(error||!key||key!==currentScope())throw Error("Unable to check recordings.");
  return data.filter(row=>inScope(row,selected)).map(row=>({
    id:"capture:"+row.id,meeting:row.meeting_id,title:row.title,date:row.start_time?.slice(0,10)||""
  }));
}
function inScope(row,selected){
  return row&&(row.visibility==="public"||row.visibility==="private"&&!selected.team_id||
    row.visibility==="team"&&!!selected.team_id&&row.team_id===selected.team_id);
}

export async function savedRecording(id,selected){
  const key=currentScope();
  const service=api.meetingIntel;
  const row=await service.transcripts.get(id,selected.session_id,selected.state);
  if(!key||key!==currentScope()||!inScope(row,selected))throw Error("Recording access changed.");
  const segments=await service.segments.list(id);
  if(key!==currentScope())throw Error("Recording access changed.");
  let turns=segments.filter(s=>s.text.trim()).map(s=>({text:s.text.trim(),seconds:s.start_ms==null?null:s.start_ms/1000}));
  if(!turns.length||segments.length>=1000){
    if(row.transcript_text?.trim())turns=row.transcript_text.split(/\n+/).map(text=>({text:text.trim(),seconds:null})).filter(t=>t.text);
    else if(segments.length>=1000)throw Error("Open the full transcript in Meeting Intelligence.");
  }
  if(!turns.length)throw Error("There’s no transcript in this recording yet. Capture the audio in Meeting Intelligence or select another meeting.");
  return {turns,title:row.title,issued:row.start_time?.slice(0,10),updated:row.updated_at};
}

// Extract locally. Do not forward a workspace recording or its search terms.
export async function captureNotes(filters,selected){
  const id=filters.meeting.slice(8);
  const capture=await savedRecording(id,selected);
  const entries=transcriptExtracts(meetingPassages(capture.turns));
  if(!entries.length)throw Error("This transcript is too short to prepare notes.");
  const source={kind:"segment",title:capture.title,issued:capture.issued,anchor:"Machine transcript",visibility:"workspace"};
  return {entries,sources:[source],recording:{turns:capture.turns,capture:id,updated:capture.updated},
    review:{kind:"meeting",publisher:"Meeting Intelligence",codes:[],requestedAI:false},outcome:"extract"};
}
