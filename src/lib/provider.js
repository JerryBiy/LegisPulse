import { supabase } from "@/lib/supabase";
import { MonthlyAiLimitError } from "./aiAllowance";

// Never forward a user's token to a provider. Only our same-origin API receives it.
export async function providerRequest(kind, body, allowRetry = false) {
  const {data:{session}} = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sign in to continue.");
  const form = body instanceof FormData;
  const response = await fetch("/api/providers/" + kind, {
    method:"POST", cache:"no-store", redirect:"error",
    headers:{Authorization:"Bearer " + session.access_token,...(form ? {} : {"Content-Type":"application/json"})},
    body:form ? body : JSON.stringify(body),
    signal:AbortSignal.timeout(kind==="georgia" ? 115000 : 65000)
  });
  if (response.status===402 && (await response.clone().json().catch(()=>null))?.error==="monthly_ai_limit")
    throw new MonthlyAiLimitError();
  if (!allowRetry && !response.ok) throw new Error(response.status === 429 ?
    "Rate limit reached. Please retry later." : "Source unavailable (" + response.status + ").");
  return response;
}
