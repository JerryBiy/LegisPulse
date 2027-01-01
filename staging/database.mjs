// Local PostgreSQL only. Never reads connection strings or connects to a Supabase project.
import { PGlite } from '@electric-sql/pglite'
import { readFile, readdir } from 'node:fs/promises'
const migrations = new URL('../supabase/migrations/', import.meta.url)
const file = (name) => readFile(new URL(name, import.meta.url), 'utf8')
export const fresh = async (options={})=> {
  const db = new PGlite(options)
  await db.waitReady
  return db
}
export async function baseline(){
  const db = await fresh()
  await db.exec(await file('./platform.sql'))
  for (const name of (await readdir(migrations)).sort()){
    if (!name.endsWith('.sql') || parseInt(name,10)>39) continue
    try { await db.exec(await readFile(new URL(name, migrations),'utf8')) }
    catch(e){ throw new Error(name+' '+e.message+' '+(e.detail||'')+' '+(e.where||'')+' at '+e.position) }
  }
  return db
}
export async function migrate(db,through=''){
  const files=(await readdir(migrations)).sort().filter(x=>/^(04[0-9]|\d{14})_.*\.sql$/.test(x))
  const last=through==='all'?files.at(-1):through?files.find(f=>f.endsWith('_'+through+'.sql')):files.find(f=>f.startsWith('045_'))
  if(!last)throw Error('Unknown migration target '+through)
  for(const name of files.slice(0,files.indexOf(last)+1)){
    const sql=await readFile(new URL(name,migrations),'utf8')
    try{await db.exec(sql)}catch(e){throw new Error(name+' '+e.message+' '+(e.detail||'')+' '+(e.where||'')+' near '+sql.slice(Math.max(0,e.position-90),Number(e.position)+100))}
  }
}
export const seed = async db=>db.exec(await file('./fixtures.sql'))
// The synthetic identity is supplied by the test driver. Access is checked by PostgreSQL.
export const request=(db,uid,sql,params=[],team=null)=>db.transaction(async tx=>{
  await tx.exec('set local role authenticated')
  await tx.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.headers',$2,true)",[uid,JSON.stringify(team ? {'x-legispulse-team':team} : {})])
  return (await tx.query(sql,params)).rows
})
