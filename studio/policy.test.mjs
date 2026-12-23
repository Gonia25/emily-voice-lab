import {readFileSync} from "node:fs"
import {normalize} from "../engine.js"
import {decide} from "../pathway-policy.js"
import {answerSatisfies, reviewAdvance} from "./policy.js"

const graph=normalize(JSON.parse(readFileSync(new URL("../emily.json", import.meta.url))))
const studio={agent:{holdUntilAnswer:true}, nodes:{}, knowledge:[], guardrails:[], memory:{}}
const go=(index, say)=>{
  const plan=decide(graph, graph.nodes[index], say, {})
  const review=reviewAdvance({source:index, utterance:say, selected:plan.selected, studio})
  return {to:plan.selected.node.index, key:plan.selected.key, stop:!!plan.selected.stop, why:plan.selected.why, hold:review?.action==="hold", line:review?.line||""}
}
const expect=(name, cond, detail)=>{
  if(!cond){console.error("FAIL", name, detail); process.exitCode=1}
  else console.log("ok", name)
}
const busy=go(0, "I'm busy, call me later")
expect("busy routes to 44", busy.to===44, busy)
expect("busy is not re-held", busy.hold===false, busy)
const yesTime=go(0, "Yes, Tuesday at 3 works")
expect("yes+time routes to 44", yesTime.to===44, yesTime)
const now=go(0, "No, now is a good time")
expect("good time routes to 43", now.to===43, now)
const civic=go(1, "I bought a Honda Civic")
expect("civic may advance", civic.hold===false && civic.to!==1, civic)
const yeah=go(1, "yeah")
expect("yeah stays and asks", yeah.hold===true && /what did you end up going with/i.test(yeah.line), yeah)
expect("yeah is not an answer", answerSatisfies(1, "yeah")===false)
expect("good is an answer", answerSatisfies(2, "It's been great")===true)
const stop=go(2, "stop")
expect("stop does not hold", stop.stop===true && stop.hold===false, stop)
if(process.exitCode) process.exit(process.exitCode)
console.log("policy tests passed")
