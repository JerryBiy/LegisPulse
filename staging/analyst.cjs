// Exercise the same app and local database as the product browser checks.
// The provider fixture supplies only public document text. No ChatGPT account is used.
const assert = require("node:assert/strict")

module.exports = async function analyst({server,page,go,click,expect,shot,uid,request}) {
  const {buildNotes}=await import('../supabase/functions/meeting-sweep/notes.js')
  const db=server.db
  await db.exec("insert into bill_session_sync_state(state,session_id,session_name,year_start,year_end,is_special,bill_count) values ('GA',9010,'2027-2028 Regular Session',2027,2028,false,0)")
  await db.exec("update bill_session_sync_state set session_name='2025-2026 Regular Session' where state='GA' and session_id=9001")
  await db.exec("update bill_session_sync_state set session_name='2026 1st Special Session' where state='GA' and session_id=9002")
  await db.exec("update legislative_bill_cache set payload=payload||jsonb_build_object('title','Education, safety and transportation in school districts') where state='GA' and session_id=9001 and bill_number='HB10'")
  await db.exec("update bills set title='Education, safety and transportation in school districts' where state='GA' and session_id=9001 and bill_number='HB10'")
  await request(db,uid,"select set_pulse_context(null,'GA',9010,'analyst')")
  const form=page.getByRole('textbox',{name:'Bill number or question'})
  const link=async name=>page.getByRole('link',{name,exact:true}).first().click()
  const ai=[]
  page.on('request',req=>{
    if(req.url().endsWith('/api/providers/analysis') || (req.url().endsWith('/api/legivo')&&req.postDataJSON()?.allowPublicAI))ai.push(req.url())
  })

  await go('/')
  await expect('Research desk')
  await expect(/No bills loaded for 2027–28/)
  await shot('Empty-session')
  await link('Summarize a bill')
  await form.fill('House Bill 10')
  await expect(/This number appears in other sessions/)
  assert.match(await page.getByRole('button',{name:/Regular|Special/}).first().innerText(),/Regular/)
  assert.equal(await page.getByRole('button',{name:'Summarize bill'}).count(),0)
  await shot('Find-session')
  await click(/2025–26 Regular.*school districts/)
  await expect('Change bill')
  assert.equal(await form.inputValue(),'HB 10')
  await page.getByLabel('Select legislative session').first().click()
  await page.getByRole('option',{name:/2026 1st Special.*4 bills/}).click()
  await expect(/2026 1st Special/)
  assert.equal(await form.inputValue(),'')
  await page.getByLabel('Select legislative session').first().click()
  await page.getByRole('option',{name:/2025–26 Regular/}).click()
  await expect(/2025–26 Regular/)
  await go('/Dashboard')
  await page.getByLabel("Search bills by number, title or sponsor").fill("House Bill 10")
  await expect("1 bill")
  await click("Filters")
  await page.getByLabel('Chamber',{exact:true}).click()
  await page.getByRole('option',{name:'Senate',exact:true}).click()
  await expect("No bills found")
  await click("Clear")
  await expect("4 bills")
  await go('/')
  await page.getByLabel('Search session bills').fill('school safety')
  await expect(/Education, safety and transportation/)
  await shot('Research-desk')
  // A phrase absent from listings can still match a bill or an amendment.
  const textRoute=async route=>{
    const {operation,params}=route.request().postDataJSON()
    if(!["searchText","previewText"].includes(operation))return route.fallback()
    assert.equal(params.sessionId,9001)
    const base={session_id:9001,phrase:params.phrase,status:"OK"}
    if(operation==="searchText")return route.fulfill({json:{...base,page:params.page,total:1,
      rows:[{id:17,number:"HB10",title:"Education bill with a text hit"}]}})
    const doc=params.document||100
    return route.fulfill({json:{...base,number:"HB10",document:doc,versions:[{name:"Passed",id:100},
      {name:"Amendment 1",id:200,amendment:true}],url:"https://www.legis.ga.gov/api/legislation/document/20252026/"+doc,
      matches:doc===200?[{page:4,before:"Provide a ",match:"panic alert",after:" system."}]:[]}})
  }
  await page.route('**/api/providers/georgia',textRoute)
  await page.getByLabel('Search session bills').fill("panic alert")
  await expect('1 full-text match')
  await click('Check passage')
  await expect(/exact phrase wasn’t found/)
  await page.getByLabel("Text version of HB 10").selectOption("200")
  await expect(/Verify adoption/)
  assert.ok((await page.getByRole("link",{name:/Page 4/}).getAttribute("href")).endsWith("/200#page=4"))
  await shot("Full-text-search")
  await go('/Dashboard')
  await page.getByLabel("Search bills by number, title or sponsor").fill("panic alert")
  await expect('1 full-text match')
  await go('/Knowledge')
  await page.getByPlaceholder('HB 268, committee or topic').fill('panic alert')
  await click('Search')
  await expect('1 full-text match')
  await go('/Legivo')
  await form.fill('panic alert')
  await click('Search bill text')
  await click('Use HB 10')
  await expect('Change bill')
  assert.equal(await form.inputValue(),'HB 10')
  await page.unroute('**/api/providers/georgia',textRoute)
  await go('/')
  await page.getByLabel('Search session bills').fill('school safety')
  await link('Summarize HB10')
  await expect('Change bill')
  await click('Change bill')
  await form.fill('school safety')
  await expect(/Education, safety and transportation/)
  await shot('Find-topic')
  await click('Committee brief')
  await form.press("Enter")
  await expect("Change bill")
  assert.equal(await form.inputValue(),'HB 10')
  await page.getByRole('button',{name:'Prepare brief',exact:true}).waitFor()
  await click('Bill summary')
  await shot('One-field')
  await form.press('Enter')
  await expect('Save privately')
  await link('Create task')
  const task=page.getByPlaceholder('Prepare a hearing checklist')
  await task.waitFor()
  assert.equal(await task.inputValue(),'Follow up on HB 10')
  await task.fill('Verify the HB 10 fiscal note before the hearing')
  await click('Add task')
  await expect('Verify the HB 10 fiscal note before the hearing')
  await click('Mark done')
  await expect(/Task updated/)
  await click('Show all')
  await click('Reopen')
  await expect('Mark done')
  await page.getByRole('link',{name:'Open HB 10'}).first().waitFor()

  // A selected question can be edited before saving. The page remains
  // available from the task list, without putting question text into the URL.
  const question='What capabilities and coordination standards will schools use to determine whether a mobile panic alert system meets this provision in each school?'
  const pdf='https://www.legis.ga.gov/api/legislation/document/20252026/100001'
  await page.route('**/api/legivo',async route=>{
    const {selected}=route.request().postDataJSON()
    await route.fulfill({json:{selected,review:{kind:'brief',document:'100001',publisher:'Fixture',pageCount:8},
      entries:[{label:'Question',analysis:question,quote:'Schools shall test emergency alerts.',extract:true,page:7}],
      sources:[{kind:'version',ref:'version:fixture',bill:'HB10',state:'GA',session:9001,visibility:'archive',
        version:'Synthetic draft',anchor:'text · p. 7',url:pdf}]}})
  })
  await go('/Legivo?intent=brief&bill=HB10&sessionId=9001')
  await click('Sources only')
  await expect(/Questions for witnesses/)
  await shot('Witness-question')
  await link('Create task from this question')
  assert.doesNotMatch(page.url(),/schools/)
  const action=await task.inputValue()
  assert.ok(action.includes('HB 10 · p. 7')&&action.endsWith(question))
  await click('Add task')
  await page.getByRole('listitem').filter({hasText:action}).first().waitFor()
  await go('/Workspace')
  await expect(action)
  assert.equal(await page.getByRole('link',{name:'Read p. 7'}).getAttribute('href'),pdf+'#page=7')
  await page.unroute('**/api/legivo')

  const operations=[]
  await page.route('**/api/providers/georgia',async route=>{
    const {operation,params}=route.request().postDataJSON()
    if(!['getBill','getBillText'].includes(operation))return route.fallback()
    operations.push([operation,params.billNumber,params.sessionId])
    const bill={bill_number:'HB10',session_id:9001,state:'GA',texts:[1,2].map(id=>({
      doc_id:id,version_number:id,lc:'LC 10 000'+id,type:'Version '+id,state_link:'https://www.legis.ga.gov/legislation/1000'
    }))}
    const content='School transportation and student safety. '.repeat(520)+(params.id===1?'The report is due in May.':'The report is due in July.')
    await route.fulfill({json:operation==='getBill'?{bill}:{text:{doc_id:params.id,mime:'text/plain',content}}})
  })
  await go('/Legivo?bill=HB10&sessionId=9001')
  await click('Sources only')
  await page.getByRole('navigation',{name:'Next steps for this bill'}).getByText('Compare versions').click()
  assert.match(page.url(),/Comparison\?bill=HB10/)
  await click('Compare Changes')
  await page.locator('ins').first().waitFor()
  assert.match((await page.locator('ins').allTextContents()).join(''),/J/)
  assert.match((await page.locator('del').allTextContents()).join(''),/M/)
  assert.equal(operations.length,3)
  assert.ok(operations.every(([,number,sid])=>sid===9001&&number==='HB10'))
  assert.deepEqual(ai,[])
  await shot('Full-text-comparison')
  await page.route('**/api/providers/analysis',async route=>{
    await route.fulfill({json:{choices:[{message:{content:JSON.stringify({summary:'The reporting deadline changes from May to July.',modified:['The due date changes.'],added:[],removed:[]})}}]}})
  })
  await click('Summarize changes with AI')
  await expect("The reporting deadline changes from May to July.")
  assert.equal(ai.length,1)
  ai.length=0
  await page.unroute('**/api/providers/analysis')
  await page.unroute('**/api/providers/georgia')

  await go('/Automations')
  const follow=page.locator("section").filter({has:page.getByRole('heading',{name:'Meeting follow-up',exact:true})}).last()
  await follow.getByText('Review schedule & enable').click()
  await follow.getByRole('button',{name:'Enable rule'}).click()
  await expect(/Rule enabled/)
  const turns=[{seconds:10,text:'The committee discussed House Bill 10 and transit funding.'},
    {seconds:94,text:'We will send the updated report tomorrow.'}]
  await db.query("insert into ga_meeting_briefs(video_id,meeting_date,session_id,chamber,title,status,origin,notes,turns) values ('12345679','2026-02-06',9001,'House','Education hearing','ready','vimeo',$1,$2)",
    [JSON.stringify(buildNotes(turns)),JSON.stringify(turns)])
  await follow.getByRole('button',{name:'Check now'}).click()
  await expect(/New drafts this check · 1/)
  await link('Open review queue')
  await click(/Education hearing.*Follow-up/)
  await expect('Open meeting notes')
  await shot('Follow-up')
  await link('Open meeting notes')
  await expect(/We will send the updated report tomorrow/)
  await shot('Meeting-notes')
  await page.getByRole('link',{name:/Summarize HB\s*10/i}).first().click()
  await expect('Change bill')
  await page.setViewportSize({width:390,height:844})
  await click('Change bill')
  await form.fill('school safety')
  await expect(/Education, safety and transportation/)
  await shot('Mobile-topic')
  await page.setViewportSize({width:1440,height:970})
  await db.exec("insert into x_feed_sync_state(state,last_error) values ('GA','402 credits') on conflict(state) do update set last_error='402 credits'")
  await db.exec("update legislative_bill_cache set payload=payload||jsonb_build_object('current_committee','Education') where state='GA' and session_id=9001 and bill_number='HB10'")
  await db.exec("update bills set current_committee='Education' where state='GA' and session_id=9001 and bill_number='HB10'")
  await page.route('**/rest/v1/calendar_events?*',route=>route.fulfill({json:[{
    id:'late-hearing',title:'Check hearing',start_time:'2026-12-16T01:30:00Z',end_time:'2026-12-16T02:30:00Z',
  }]}))
  for(const [route,heading] of [['Committees','Georgia Legislative Committees'],['XFeed','X Feed'],['Calendar','Calendar'],
    ['MeetingIntelligence','Meeting Intelligence'],['Settings','Account Settings']]){
    if(route==='XFeed'){
      // Stable press records even after refreshing the bundled backups.
      const office=(host,id)=>({available:false,checked:'2099-01-01T00:00:00Z',records:[{
        id,title:'Public release '+id,url:'https://'+host+'/release/',date:'2026-12-23T17:00:00Z',bills:['SB3EX']
      }]})
      await page.route('**/api/updates/georgia',r=>r.fulfill({json:{
        xEnabled:false,house:office('house-press.com',1),senate:office('senatepress.net',2)
      }}))
    }
    await go('/'+route)
    await page.getByRole('heading',{name:heading,exact:true}).first().waitFor()
    if(route==='Committees'){
      await click(/House of Representatives committees/)
      await click(/^Education/)
      const allBills=page.getByRole('button',{name:/^All Bills\s*1$/})
      await allBills.waitFor()
      assert.equal(await allBills.getAttribute('aria-pressed'),'true')
      await click(/^Tracked bills\s*\d+$/i)
      await expect('All Saved')
      await allBills.click()
    }
    if(route==='Calendar'){
      await expect('Eastern time')
      const hearing=page.locator('[data-date="2026-12-15"]').getByRole('button',{name:/Check hearing/})
      await hearing.waitFor()
      assert.match(await hearing.innerText(),/8:30/)
      await hearing.click()
      assert.equal(await page.locator('input[type=datetime-local]').first().inputValue(),'2026-12-15T20:30')
      await page.keyboard.press('Escape')
    }
    if(route==='XFeed'){
      await expect('House & Senate releases')
      await expect(/Saved .* ET/)
      const xSearch=new URL(await page.getByRole('link',{name:/Latest on X/}).getAttribute('href'))
      assert.equal(xSearch.origin,'https://x.com')
      assert.equal(xSearch.searchParams.get('f'),'live')
      assert.match(xSearch.searchParams.get('q'),/^from:GAHouseHub OR from:GASenatePress$/i)
      await shot('Georgia-releases')
      await page.getByLabel('Search press releases').fill('SB 3 EX')
      await expect('SB 3EX')
      await page.getByLabel('Press office').selectOption('house')
      assert.ok(await page.locator('ol a[href^="https://house-press.com/"]').count())
      assert.equal(await page.locator('ol a[href^="https://senatepress.net/"]').count(),0)
      await click('Bill activity')
      await expect('Georgia bill activity')
      await page.getByLabel('Search session bills').fill('HB 10')
      await expect(/Education, safety and transportation/)
      await click('Saved X posts')
      await expect(/Automatic X collection and X alerts are off/)
      await click('All Official X Posts')
      await expect('No X Posts Yet')
      await page.unroute('**/api/updates/georgia')
      await page.route('**/api/updates/georgia',async r=>{
        const response=await r.fetch()
        await r.fulfill({json:{...await response.json(),xEnabled:true}})
      })
      await go('/XFeed')
      await click('Saved X posts')
      await expect(/credit or payment issue/)
      await page.unroute('**/api/updates/georgia')
    }
    await shot(route)
    assert.equal(await page.getByText('This view could not load.').count(),0)
  }
  // A copied meeting URL has no router state. Newly observed meetings may
  // only be available in the current user's RLS-protected observation cache.
  const meeting = {
    id:'legis-calendar-test', title:'Calendar test committee', chamber:2,
    start_time:'2026-12-15T12:00:00-05:00', end_time:'2026-12-15T18:00:00Z',
  }
  await request(db,uid,`insert into meeting_observations(state,session_id,id,start_time,data)
    values('GA',9001,$1,$2,$3)`,['GA:9001:'+meeting.id,meeting.start_time,JSON.stringify(meeting)])
  await request(db,uid,`insert into meeting_agenda_workspaces
    (state,session_id,meeting_id,meeting_title,meeting_start,committee_name,official_agenda_bill_numbers)
    values('GA',9001,$1,$2,$3,'Calendar test','{}')`,[meeting.id,meeting.title,meeting.start_time])
  const recalled=[{seconds:1565,text:'The committee discussed Senate Bill 10 EX on election equipment.'}]
  const priorNotes={...buildNotes(recalled),bills:[{bill:'SB10',seconds:1565}]}
  await db.query("insert into ga_meeting_briefs(video_id,meeting_date,session_id,chamber,title,status,origin,notes,turns) values ('12345680','2026-12-15',9001,'Senate','Senate Calendar test committee, December 15, 2026','ready','vimeo',$1,$2)",
    [JSON.stringify(priorNotes),JSON.stringify(recalled)])
  await go('/MeetingWorkspace?meetingId='+meeting.id+'&sessionId=9001&state=GA')
  await expect(meeting.title)
  await expect('Tuesday, December 15, 2026')
  await expect('12:00 PM ET')
  await expect('No bills on the working agenda')
  await shot('Meeting-direct-link')
  await link('Open automatic notes')
  await expect(/Synthetic SB10/)
  await shot('Special-session-mention')
  assert.equal(await page.getByRole('link',{name:'Summarize SB10',exact:true}).count(),0)
  await link('Open working agenda')
  await expect(meeting.title)
  await link('Open automatic notes')
  await click(/SB 10EX .*Switch to 2026 1st Special/)
  await expect('Change bill')
  assert.equal(await form.inputValue(),'SB 10')
  assert.equal(new URL(page.url()).searchParams.get("sessionId"),'9002')
  await go('/MeetingWorkspace?meetingId='+meeting.id+'&sessionId=9002&state=GA')
  await expect('Meeting not found')
  assert.deepEqual(ai,[])
  console.log('Analyst checks passed, including session changes, long documents, tasks and meeting follow-up')
}
