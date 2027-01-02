// Supabase Edge Function: transcribe-meeting
// ─────────────────────────────────────────────────────────────────────────────
// Server-side speech-to-text endpoint for the Meeting Intelligence feature.
// It keeps the STT provider key OFF the client and writes transcript segments
// straight into the database (where the UI is subscribed via realtime).
//
// It transcribes ONE audio chunk per request and appends a segment. A separate
// long-running worker is responsible for:
//   1. Resolving a meeting's pullable audio/HLS URL  (see README — this is the
//      one genuinely unsolved piece: the meeting video is a Vimeo embed).
//   2. Pulling the live audio and slicing it into ~15-30s chunks.
//   3. POSTing each chunk here.
//
// Why a worker and not a long loop in this function: Supabase Edge Functions
// have a wall-clock limit, so they can't sit on a multi-hour stream. This
// function is the stateless, secret-holding transcription step; the worker is
// the always-on driver. See README.md.
//
// Request (POST, JSON):
//   {
//     "transcript_id": "uuid",      // existing meeting_transcripts row
//     "seq": 12,                     // monotonically increasing segment index
//     "audio_base64": "…",           // base64 audio chunk (webm/ogg/mp3/wav)
//     "mime": "audio/webm",          // optional, defaults to audio/webm
//     "start_ms": 240000,            // optional segment offset
//     "end_ms": 260000               // optional
//   }
//
// Env (set via `supabase secrets set`):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (provided automatically on deploy)
//   STT_PROVIDER          "openai" | "deepgram"   (default: openai)
//   OPENAI_API_KEY        required if STT_PROVIDER=openai
//   OPENAI_TRANSCRIBE_MODEL  default "whisper-1"
//   DEEPGRAM_API_KEY      required if STT_PROVIDER=deepgram
//   TRANSCRIBE_SHARED_SECRET  required in the worker and Edge environment as
//                             `x-transcribe-secret` header.

import { createClient } from "npm:@supabase/supabase-js@2.98.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-transcribe-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function transcribeOpenAI(bytes: Uint8Array, mime: string): Promise<string> {
  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const model = Deno.env.get("OPENAI_TRANSCRIBE_MODEL") || "whisper-1";
  const baseUrl = Deno.env.get("OPENAI_BASE_URL") || "https://api.openai.com/v1";

  const form = new FormData();
  const ext = "wav";
  form.append("file", new Blob([bytes], { type: mime }), `chunk.${ext}`);
  form.append("model", model);

  const res = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    redirect:"error",signal:AbortSignal.timeout(60000),body: form,
  });
  if (!res.ok) throw new Error(`OpenAI STT ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return String(data?.text || "").trim();
}

async function transcribeDeepgram(bytes: Uint8Array, mime: string): Promise<string> {
  const key = Deno.env.get("DEEPGRAM_API_KEY");
  if (!key) throw new Error("DEEPGRAM_API_KEY is not set");
  const res = await fetch(
    "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": mime },
      redirect:"error",signal:AbortSignal.timeout(60000),body: bytes,
    },
  );
  if (!res.ok) throw new Error(`Deepgram STT ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return String(
    data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || "",
  ).trim();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // Mandatory shared-secret gate for the worker.
  const requiredSecret = Deno.env.get("TRANSCRIBE_SHARED_SECRET");
  if (!requiredSecret || req.headers.get("x-transcribe-secret") !== requiredSecret) {
    return json({ error: "unauthorized" }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }

  const transcriptId = payload.transcript_id as string;
  const audioB64 = payload.audio_base64 as string;
  const mime = (payload.mime as string) || "audio/wav";
  const seq = Number(payload.seq ?? 0);
  if (typeof transcriptId !== "string" || !/^[0-9a-f-]{36}$/i.test(transcriptId) ||
      typeof audioB64 !== "string" || !audioB64 || audioB64.length > 8_000_000 ||
      !Number.isSafeInteger(seq) || seq < 0 || !["audio/webm","audio/ogg","audio/mpeg","audio/wav"].includes(mime)) {
    return json({ error: "transcript_id and audio_base64 are required" }, 400);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const authorized = async () => {
    const { data, error } = await supabase.rpc("pulse_worker_authorized", { p_id: transcriptId });
    return !error && data === true;
  };
  if (!await authorized()) return json({ error: "Job unavailable" }, 403);
  const provider = (Deno.env.get("STT_PROVIDER") || "openai").toLowerCase();
  if(!["openai","deepgram"].includes(provider)||!Deno.env.get(provider==="deepgram"?"DEEPGRAM_API_KEY":"OPENAI_API_KEY")){
    return json({error:"Transcription not configured"},503);
  }
  // The worker now emits bounded 16 kHz mono PCM. A service cannot charge
  // someone else's allowance by sending a user id or a claimed duration.
  const {data: owner,error:ownerError}=await supabase.from("meeting_transcripts")
    .select("created_by").eq("id",transcriptId).maybeSingle();
  if(ownerError||!owner?.created_by)return json({error:"Job unavailable"},403);
  if(mime!=="audio/wav")return json({error:"Use the current PCM worker"},400);

  let text = "";
  try {
    const bytes = base64ToBytes(audioB64);
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const tag=(offset:number)=>String.fromCharCode(...bytes.subarray(offset,offset+4));
    if(bytes.length<44||bytes.length>2100000||tag(0)!=="RIFF"||tag(8)!=="WAVE"||tag(12)!=="fmt "||
      view.getUint32(4,true)!==bytes.length-8||view.getUint32(16,true)!==16||view.getUint16(20,true)!==1||
      view.getUint16(22,true)!==1||view.getUint32(24,true)!==16000||view.getUint16(34,true)!==16)
        return json({error:"Invalid audio format"},400);
    let pos=36;
    if(tag(pos)==="LIST")pos+=8+view.getUint32(pos+4,true);
    if(tag(pos)!=="data"||view.getUint32(pos+4,true)!==bytes.length-pos-8||bytes.length<=pos+8)
      return json({error:"Invalid audio length"},400);
    const seconds=Math.ceil((bytes.length-pos-8)/32000);
    const model=Deno.env.get("OPENAI_TRANSCRIBE_MODEL")||"whisper-1";
    const rate=provider==="deepgram"?Number(Deno.env.get("PULSE_DEEPGRAM_USD_PER_MINUTE"))*1e6:
      model==="whisper-1"?6000:model==="gpt-transcribe"?4500:0;
    if(!Number.isFinite(rate)||rate<=0)return json({error:"Missing audio price"},503);
    const amount=Math.ceil(seconds*rate/60);
    const {data,error}=await supabase.rpc("reserve_ai_cost",{p_user_id:owner.created_by,p_kind:"transcribe",p_amount:amount});
    if(error)return json({error:"Allowance unavailable"},503);
    if(!data)return json({error:"monthly_ai_limit"},402);
    const ticket=data;
    let billed=amount;
    try{
      text =
      provider === "deepgram"
        ? await transcribeDeepgram(bytes, mime)
        : await transcribeOpenAI(bytes, mime);
    }catch(e){
      if(e instanceof Error&&/^(OpenAI STT|Deepgram) (400|401|402|403|404|413|415|422|429):/.test(e.message))billed=0;
      throw e;
    }finally{
      await supabase.rpc("finish_ai_cost",{p_ticket:ticket,p_amount:billed});
    }
  } catch {
    return json({ error: "Transcription unavailable" }, 502);
  }

  if (!text) return json({ ok: true, text: "", skipped: "empty" });
  if (!await authorized()) return json({ error: "Job unavailable" }, 403);
  // Insert the segment.
  const { error: segErr } = await supabase
    .from("meeting_transcript_segments")
    .insert({
      transcript_id: transcriptId,
      seq,
      start_ms: payload.start_ms ?? null,
      end_ms: payload.end_ms ?? null,
      text,
    });
  if (segErr) return json({ error: "Segment unavailable" }, 500);

  // Append to the denormalized transcript_text + mark live.
  const { data: row } = await supabase
    .from("meeting_transcripts")
    .select("transcript_text")
    .eq("id", transcriptId)
    .maybeSingle();
  const merged = `${row?.transcript_text || ""} ${text}`.trim();
  await supabase
    .from("meeting_transcripts")
    .update({ transcript_text: merged, status: "live" })
    .eq("id", transcriptId).in("status", ["requested", "live"]);

  return json({ ok: true, text });
});
