// Local synthetic browser driver. The live application uses the existing Supabase SDK.
export async function emailPreview({ body, url, method, run }) {
  const id = url.searchParams.get("id")?.replace(/^eq\./,"")
  const owner = url.searchParams.get("user_id")?.replace(/^eq\./,"")
  const changes = [body.name, body.description ?? "", JSON.stringify(body.recipients), JSON.stringify(body.extra ?? {})]
  if (method === "POST") {
    return run(`insert into public.email_lists(id,user_id,name,description,recipients,extra)
      values($1,$2,$3,$4,$5,$6) returning *`, body.id, body.user_id, ...changes)
  }
  if (!owner) throw Error("Missing list owner")
  if (method === "GET") return run("select * from public.email_lists where user_id=$1",owner)
  if (!id) throw Error("Missing list ID")
  if (method === "PATCH") {
    return run(`update public.email_lists set name=$3,description=$4,recipients=$5,extra=$6
      where user_id=$1 and id=$2 returning *`, owner,id,...changes)
  }
  if (method === "DELETE") return run("delete from public.email_lists where user_id=$1 and id=$2",owner,id)
  throw Error("Unsupported email list operation")
}
