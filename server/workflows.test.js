import test from "node:test"
import assert from "node:assert/strict"
import { evaluate } from "./workflowsEvaluation.js"
import { benchmark, rankAttention, rankingRelease } from "../src/lib/workflowsRanking.js"

test("Approved synthetic scope and citation regression suite", () => {
  const report=evaluate()
  assert.equal(report.passed,true,JSON.stringify(report))
  assert.equal(report.proposed.relevant,report.samples)
  assert.equal(report.proposed.authorized,report.samples)
  assert.equal(report.proposed.cited,report.samples)
})
test("A deliberately worse ranker, leaked row and fabricated title all fail their gates",()=>{
  const worse=evaluate((...args)=>rankAttention(...args).reverse())
  assert.equal(worse.passed,false)
  assert.ok(worse.gates.includes("relevant"))
  assert.ok(worse.gates.includes("deadlines"))
  const leak=evaluate((...args)=>[...rankAttention(...args),{id:"forbidden"}])
  assert.ok(leak.gates.includes("authorized"))
  const fabricated=evaluate((...args)=>rankAttention(...args).map(row=>({...row,title:"Fabricated",url:"/unsupported"})))
  assert.ok(fabricated.gates.includes("grounded"))
  assert.ok(fabricated.gates.includes("cited"))
})
test("Review is mandatory for canary or full rollouts. Unknown releases and rollback revert to the baseline",()=>{
  const approval=benchmark+"/priority-v2"
  assert.equal(rankingRelease("canary-v2","user00"),"priority-v1")
  assert.equal(rankingRelease("priority-v2","user00","old/priority-v2"),"priority-v1")
  assert.equal(rankingRelease("canary-v2","user00",approval),"priority-v2")
  assert.equal(rankingRelease("canary-v2","userfe",approval),"priority-v1")
  assert.equal(rankingRelease("priority-v2","userfe",approval),"priority-v2")
  assert.equal(rankingRelease("unknown","user00",approval),"priority-v1")
  assert.equal(rankingRelease("","user00",approval),"priority-v1")
})
