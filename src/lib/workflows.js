import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { supabase } from "@/lib/supabase"
import { useWorkspace } from "@/lib/WorkspaceContext"

const knownFailures = [
  "Recipients changed or are invalid", "Rule changed", "The draft or source changed",
  "Workspace changed", "Too many checks", "Review the exact text", "Invalid rule settings",
  "Invalid subject"
]

// The scoped query provider gets replaced on account, role or tenant changes.
// Never retry a write after an ambiguous response, or expose SQL or request bodies.
export function useWorkflows(details = false) {
  const { selected } = useWorkspace()
  const client = useQueryClient()
  const key = ["workflows", selected]
  async function call(action, body, signal = undefined) {
    const request = supabase.rpc("workflow_center", {
      p_action:action,
      p_body:{ ...body, state:selected.state, session_id:selected.session_id, office:selected.team_id || "personal" }
    })
    const { data, error } = await (signal ? request.abortSignal(signal) : request)
    if (error) {
      if (knownFailures.some(prefix => error.message?.startsWith(prefix))) throw Error(error.message)
      if (error.code === "42501") throw Error("Access changed. Check your workspace and refresh.")
      if (error.code === "23514") throw Error("Check the text and limits in your form.")
      throw Error("Unable to verify this request. Refresh your workspace before retrying.")
    }
    return data
  }
  const query = useQuery({
    queryKey:[...key, details],
    queryFn:({ signal }) => call(details ? "view" : "summary", {}, signal),
    staleTime:10000, gcTime:0, refetchOnWindowFocus:"always", refetchInterval:30000, retry:1
  })
  const mutation = useMutation({
    mutationFn:(/** @type {{action: string,body: object}} */ { action, body }) => call(action, body),
    retry:false,
    gcTime:0,
    onSettled:() => client.invalidateQueries({ queryKey:key })
  })
  return {
    data:query.isError ? null : query.data,
    error:query.error,
    isLoading:query.isLoading,
    pending:mutation.isPending,
    refresh:query.refetch,
    act:(action, body) => mutation.mutateAsync({ action, body })
  }
}
