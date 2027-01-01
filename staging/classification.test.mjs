import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {determineBillType} from '../src/services/legiscanMapping.js'
const source=JSON.parse(await readFile(new URL('../docs/phase-8/ga-snapshot.json',import.meta.url),'utf8'))

// A blocked release goes to source review. No speculative fallback.
function check(rows){
  const ids=new Set()
  for(const row of rows){
    const split=row.year_start<2023?'development':row.year_start<2025?'validation':'holdout'
    if(row.state!=='GA'||row.split!==split||ids.has(row.session_id)||row.mismatches!==0||
       row.abstained!==0||row.n!==row.bills+row.resolutions||!row.n)return 'review'
    ids.add(row.session_id)
  }
  return ['development','validation','holdout'].every(split=>rows.some(r=>r.split===split))?'keep rules':'review'
}
test('GA identifier baseline, time split and change detection',()=>{
  assert.equal(check(source),'keep rules')
  for(const chamber of ['H','S']){
    assert.equal(determineBillType(chamber+'B638'),'bill')
    assert.equal(determineBillType(chamber+'R123'),'resolution')
  }
  for(const patch of [{mismatches:1},{abstained:1},{state:'OTHER'},{split:'holdout'}]){
    assert.equal(check([{...source[0],...patch},...source.slice(1)]),'review')
  }
  assert.equal(check([...source,source[0]]),'review')
  assert.equal(check(source.filter(r=>r.split!=='holdout')),'review')
})
