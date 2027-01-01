import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    "Supabase env vars missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your .env file.",
  );
}

// Each request can narrow the database's selected office. This is never a grant.
let current = { key: "", team: "personal" };
export const currentScope = () => current.key;
export function bindScope(snapshot) {
  const selected = snapshot?.selected;
  const team = selected?.team_id || "personal";
  const access = snapshot?.workspaces.find(w => w.id === team);
  current = { key: snapshot ? JSON.stringify([snapshot.principal,selected,access?.access,access?.abilities]) : "", team };
}
export const supabase = createClient(supabaseUrl ?? "", supabaseAnonKey ?? "", {
  global: {
    fetch: (url, init) => {
      const path = new URL(typeof url === "string" || url instanceof URL ? url : url.url).pathname;
      if (!/^\/(rest|storage)\//.test(path) || /\/rpc\/(set_)?pulse_context$/.test(path)) return fetch(url, init);
      const headers = new Headers(init?.headers);
      headers.set("x-legispulse-team",current.team);
      const key = current.key;
      return fetch(url,{...init, headers,cache:"no-store"}).then(response=>{
        if (key !== current.key) throw Error("Workspace changed. Refresh this view.");
        return response;
      });
    }
  }
});
