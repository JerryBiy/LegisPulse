// Requires an existing Playwright install with Chromium, or BROWSER_PATH pointing at Edge.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const shots=path.resolve(process.argv[2]||'staging-screenshots')
const A='20000000-0000-4000-8000-000000000001', B='20000000-0000-4000-8000-000000000002'
const U='10000000-0000-4000-8000-000000000002'
async function run(){
 const {preview,origin}=await import('./local.mjs')
 const server=await preview()
 let browser
 try{
  fs.mkdirSync(shots,{recursive:true})
  browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']})
  const c=await browser.newContext({viewport:{width:1440,height:940},serviceWorkers:'block'})
  await c.routeWebSocket(/.*/,()=>{})
  await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  const page=await c.newPage()
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message); console.log(e.stack?.slice(0,640))})
  page.setDefaultTimeout(4500)
  async function snap(name){
    await page.waitForTimeout(350)
    console.log(name,(await page.locator('body').innerText()).slice(-230).replaceAll('\n',' / '))
    await page.screenshot({path:path.join(shots,name+'.png')})
  }
  const workspace=page.getByLabel('Office / workspace')
  const profile=page.getByLabel('Work profile')
  const pick=async(team)=>{
    await workspace.selectOption(team)
    await page.waitForFunction(id=>document.querySelector('select')?.value===id,team)
    await page.waitForTimeout(320)
  }
  await page.goto(origin+'/Team?fixture=2')
  await snap('personal')
  assert.equal(await workspace.inputValue(),'')
  await pick(A)
  await profile.selectOption('analyst')
  await page.getByText(/Compare legislation and evidence/).first().waitFor()
  assert.equal(await workspace.inputValue(),A)
  await page.getByLabel('Select legislative session').first().click()
  await page.getByRole('option',{name:/Regular/}).click()
  await page.getByText(/Regular/).first().waitFor()
  await snap('river')
  await page.getByText('Team Notes',{exact:true}).first().click()
  await page.getByText(/River team memo/).first().waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes('Private draft'))
  await snap('notes')
  assert.equal((await server.db.query('select session_id from pulse.contexts where principal=$1',[U])).rows[0].session_id,9001)
  await pick(B)
  await snap('pine')
  await page.getByText('Team Notes',{exact:true}).first().click()
  await page.waitForTimeout(400)
  assert.ok(!(await page.locator('body').innerText()).includes('River team memo'))
  assert.equal(await profile.inputValue(),'analyst')
  assert.equal(await page.getByText('River office',{exact:true}).filter({visible:true}).count(),0)
  await pick(A)
  const {request}=await import('./database.mjs')
  const owner=U.slice(0,-1)+'1'
  await request(server.db,owner,"select set_pulse_context($1,'GA',9001,'staff')",[A])
  await request(server.db,owner,"select remove_team_member(id) from team_members where user_id=$1 and team_id=$2",[U,A])
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.waitForFunction(()=>document.querySelector('select')?.value==='')
  assert.equal(await workspace.locator('option[value="'+A+'"]').count(),0)
  await snap('revoked')
  for(const route of ['Dashboard','TrackedBills','Comparison','EmailLists']){
    await page.goto(origin+'/'+route)
    await workspace.waitFor()
    await snap(route)
    if(route==='Dashboard'){
      for(const [label,verb,count] of [['Tracking','DELETE',0],['Track','POST',1]]){
        const response=page.waitForResponse(r=>r.url().includes('/tracked_bill_ids')&&r.request().method()===verb)
        const card=page.locator('div').filter({has:page.getByText('SB10',{exact:true})}).filter({has:page.getByRole('button',{name:label,exact:true})}).last()
        await card.getByRole('button',{name:label,exact:true}).first().click()
        assert.ok((await response).ok())
        assert.equal((await request(server.db,U,"select * from tracked_bill_ids where bill_number='SB10'")).length,count)
      }
      console.log('Dashboard tracking removed and restored')
    }
    if(route==='TrackedBills'){
      await page.getByText('Senate Bills',{exact:true}).first().click()
      await page.getByText(/SB 0.100/).first().click()
      await page.getByText('View Details',{exact:true}).first().click()
      await page.getByRole('button',{name:'Edit',exact:true}).first().click()
      const editor=page.locator('.ql-editor[contenteditable=true]').first()
      await editor.click()
      await page.keyboard.type('Synthetic draft')
      await page.getByText('Synthetic draft',{exact:true}).first().waitFor()
      await page.keyboard.press('Control+a')
      await page.getByRole('button',{name:'Bold',exact:true}).first().click()
      await editor.locator('strong').waitFor()
      await snap('editor')
      const saved = page.waitForResponse(r=>r.url().includes('/user_bill_metadata') && r.request().method()==='POST')
      await page.getByRole('button',{name:'Save',exact:true}).first().click()
      assert.ok((await saved).ok())
      const stored=await request(server.db,U,"select analysis from user_bill_metadata where bill_number='SB10'")
      assert.match(JSON.stringify(stored),/<strong>Synthetic(?: |&nbsp;)draft<\/strong>/)
      assert.equal((await request(server.db,owner,"select * from user_bill_metadata")).length,0)
    }
  }
  await page.setViewportSize({width:390,height:844})
  await page.goto(origin+'/Team?fixture=3')
  await workspace.waitFor()
  await snap('mobile')
  assert.equal(await workspace.inputValue(),B)
  assert.deepEqual(errors,[])
  console.log('Browser checks passed')
 }finally{await browser?.close();await server.close()}
}
run().catch(e=>{console.error(e.message.slice(0,600));process.exitCode=1})
