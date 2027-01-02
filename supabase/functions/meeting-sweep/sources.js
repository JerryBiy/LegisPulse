// Anonymous reads from the same public rooms linked by the Georgia calendar.
// A room is reusable. Never infer a meeting identity from the room alone.
export const rooms=[
  "10478752","10660936","11035477","11035926","11229026","11368491","11689327","8972626",
  "8988696","8988912","8988920","8988922","8988927","8988933","8988941","8988946",
  "9027934","9076378","9076396","9076408","9076493","9076500","9592626","9603707"
];
const owners=new Map([[138794257,"House"],[138794852,"Senate"]]);
const api="https://api.georgiacommons.org/api/";
const pub="https://georgiacommons.org/state/legislative/meetings/";
const check=ok=>{if(!ok)throw Error("unverified source")};
export const videoId=id=>typeof id==="string"&&/^[1-9]\d{5,14}$/.test(id);
export const roomId=link=>String(link||"").match(/^https:\/\/vimeo\.com\/showcase\/([1-9]\d{5,12})\/?(?:\?.*)?$/i)?.[1];
export const isDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function localDate(date){
  const parts=new Intl.DateTimeFormat("en-US",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"America/New_York"}).formatToParts(date);
  const row=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return [row.year,row.month,row.day].join("-");
}
const clean=t=>String(t||"").replace(/<[^>]{0,256}>/g," ").replace(/&amp;/g,"&").replace(/&#0*39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g," ").trim();
export function meetingDate(title){
  const iso=title.match(/\b(20\d\d-\d\d-\d\d)\b/);
  const short=title.match(/\b(\d{1,2})[./-](\d{1,2})[./-](?:20)?(\d{2})\b/);
  const d=iso?.[1]||(short&&"20"+short[3]+"-"+short[1].padStart(2,"0")+"-"+short[2].padStart(2,"0"));
  return isDate(d)?d:null;
}
export function sessionFor(sessions,day,name=""){
  if(!isDate(day))return null;
  const special=/\bspecial(?: session)?\b/i.test(name);
  const year=Number(day.slice(0,4));
  const found=sessions.filter(s=>s.state==="GA"&&s.year_start<=year&&s.year_end>=year&&!!s.is_special===special);
  return found.length===1?found[0]:null;
}
export function parseRoom(html){
  const out=[];
  for(const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
    const page=JSON.parse(m[1]);
    for(const list of page["@graph"]||[page]){
      for(const v of list.itemListElement||[]){
        const id=v.embedUrl?.match(/^https:\/\/player\.vimeo\.com\/video\/([1-9]\d{5,14})(?:\?|$)/)?.[1];
        if(v["@type"]==="VideoObject"&&id)out.push({id,title:clean(v.name),uploaded:v.uploadDate?.slice(0,10)});
      }
    }
  }
  check(out.length);
  return out.slice(0,16);
}
export function inspectVideo(id,config){
  const v=config.video;
  const chamber=owners.get(Number(v?.owner?.id));
  check(videoId(id)&&String(v?.id)===id&&chamber&&v.privacy==="anybody"&&v.title);
  const stage=v.live_event?.status;
  const live=["streaming","live","started","active"].includes(stage);
  const pending=!live&&(stage==="pending"||!(v.duration>0)&&!["ended","archived"].includes(stage));
  const title=clean(v.title).slice(0,360);
  const tracks=(config.request?.text_tracks||[]).filter(t=>/^en(?:-|$)/i.test(t.lang))
    .sort((a,b)=>Number(a.lang!=="en")-Number(b.lang!=="en"));
  const caption=[...tracks.map(t=>t.url),v.live_event?.subtitleUrl]
    .find(u=>typeof u==="string"&&/^https:\/\/captions\.vimeo\.com\/captions\/[0-9]+\.vtt(?:\?|$)/.test(u));
  return {id,chamber,title,day:meetingDate(title),live,pending,caption};
}

export function mergeCues(cues){
  const turns=[];
  for(const cue of cues){
    const seconds=cue.start, text=clean(cue.text);
    if(!text||/^\[(?:music|silence|applause|inaudible)\]$/i.test(text))continue;
    check(Number.isFinite(seconds)&&seconds>=0&&seconds<86400&&text.length<=20000);
    const prev=turns.at(-1);
    if(prev&&seconds>=prev.seconds&&seconds-prev.seconds<=18&&prev.text.length+text.length<=460&&!/[.!?]["']?$/.test(prev.text)){
      prev.text+=" "+text;
    }else turns.push({text,seconds});
  }
  return turns;
}

export function publicSources(parseVtt,send=fetch){
  async function body(url,max=2500000){
    const res=await send(url,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(8500)});
    if(!res.ok||res.redirected||Number(res.headers.get("content-length"))>max){
      await res.body?.cancel();
      throw Error(res.status===429?"limited":"source unavailable");
    }
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let total=0,data="";
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>max){await reader.cancel();throw Error("source too large")}
      data+=decoder.decode(value,{stream:true});
    }
    return data+decoder.decode();
  }
  const json=async url=>JSON.parse(await body(url));
  return {
    async room(id){
      check(/^[1-9]\d{5,12}$/.test(id));
      return parseRoom(await body("https://vimeo.com/showcase/"+id,900000));
    },
    async video(id){
      check(videoId(id));
      return inspectVideo(id,await json("https://player.vimeo.com/video/"+id+"/config"));
    },
    async captions(url){
      check(/^https:\/\/captions\.vimeo\.com\/captions\/[0-9]+\.vtt(?:\?|$)/.test(url));
      const data=await body(url);
      const result=parseVtt(data,{strict:false});
      check(Array.isArray(result?.cues)&&result.cues.length>0&&!result.errors?.length);
      return mergeCues(result.cues);
    },
    async recent(){
      const page=await json(api+"search?collection=legislative_meetings&doc_type=meeting_transcript&items=false&facets=false&passages=0&limit=100&sort=newest");
      return page.results.filter(m=>m.collection==="legislative_meetings"&&m.doc_type==="meeting_transcript"&&
        /^meeting:20\d\d-\d\d-\d\d\/(?:house|senate|joint)[a-z0-9-]*$/.test(m.id)&&m.date===m.id.slice(8,18)&&
        isDate(m.date)&&m.url===pub+m.id.slice(8)&&m.title);
    },
    async commons(m,sessions){
      const path="documents/"+m.id;
      const doc=await json(api+path);
      const id=String(doc.meeting_id);
      const session=sessionFor(sessions,m.date,doc.session?.name);
      check(session&&doc.session?.name?.includes(String(session.year_start))&&doc.session.name.includes(String(session.year_end))&&
        doc.corpus?.id===m.id&&doc.slug===m.id.slice(8)&&doc.meeting_date===m.date&&doc.url===m.url&&
        videoId(id)&&doc.video_url==="https://vimeo.com/"+id&&doc.transcript_path==="/api/"+path+"/parts/transcript");
      const turns=[];
      let total;
      for(let page=0;page<20;page++){
        const data=await json(api+path+"/parts/transcript?start="+turns.length+"&limit=500");
        if(!page)total=data.total_turns;
        check(Number.isSafeInteger(total)&&total>0&&total<=10000&&data.total_turns===total&&data.start===turns.length&&
          data.meeting?.slug===doc.slug&&String(data.meeting.meeting_id)===id&&data.meeting.meeting_date===m.date&&
          Array.isArray(data.turns)&&data.turns.length>0&&data.turns.length<=500);
        for(const t of data.turns){
          check(t.seq===turns.length&&Number.isFinite(t.start_seconds)&&t.start_seconds>=0&&t.start_seconds<86400&&
            typeof t.text==="string"&&t.text.trim()&&t.text.length<20000);
          turns.push({seconds:t.start_seconds,text:t.text.trim()});
        }
        if(data.next_start==null)break;
        check(data.next_start===turns.length&&turns.length<total);
      }
      check(turns.length===total);
      return {video_id:id,session_id:session.session_id,meeting_date:m.date,title:clean(m.title).slice(0,360),
        chamber:/\/senate/.test(m.id)?"Senate":"House",origin:"commons",commons_id:m.id,turns,status:"ready"};
    }
  };
}
