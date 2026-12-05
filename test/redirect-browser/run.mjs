import assert from "node:assert/strict"
import {createServer} from "node:http"
import {readFile} from "node:fs/promises"
import {build} from "esbuild"
import {chromium} from "playwright-core"

const selected=process.argv[2]??"all"
const scenarios=[
 {engine:"effect",name:"guard-ready",dispatch:false,next:"ready"},
 {engine:"tanstack",name:"guard-ready",dispatch:false,next:"ready"},
 {engine:"effect",name:"guard-current-redirect",dispatch:false,next:"redirect"},
 {engine:"tanstack",name:"guard-current-redirect",dispatch:false,next:"redirect"},
 {engine:"effect",name:"dispatch-ready",dispatch:true,next:"ready"},
 {engine:"effect",name:"dispatch-current-redirect",dispatch:true,next:"redirect"},
 {engine:"effect",name:"dispatch-back",dispatch:true,next:"back"},
 {engine:"effect",name:"dispatch-uncontested",dispatch:true,next:"uncontested"}
]
const fault=selected==="fault"
const cases=fault?scenarios.filter(x=>x.name==="dispatch-ready"):scenarios.filter(x=>selected==="all"||selected===x.name)
assert.ok(cases.length)
const wait=async(promise,label)=>{
 let timer
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),7000)})])}
 finally{clearTimeout(timer)}
}
const gate=()=>({started:Promise.withResolvers(),release:Promise.withResolvers(),closed:Promise.withResolvers(),completed:Promise.withResolvers()})
const options={bundle:true,format:"esm",write:false,metafile:true,preserveSymlinks:true,jsx:"automatic",conditions:["module","production"],define:{"process.env.NODE_ENV":'"production"'}}
// Test-only negative: keep native-location cancellation and disable the signal
// for accepted same-entry commands. No changes to the checkout or output bytes.
const faultPlugin={name:"disable-same-entry-cancellation",setup(build){
 build.onLoad({filter:/[/\\]dist[/\\]effect-ui\.js$/},async args=>{
  const contents=await readFile(args.path,"utf8"),needle="Deferred.doneUnsafe(pendingDispatch, Effect.void);"
  assert.equal(contents.split(needle).length,2,"negative control must match exactly one signal")
  return {contents:contents.replace(needle,"if (command === undefined) "+needle),loader:"js"}
 })
}}
// The linked checkout has dev dependencies of its own. Resolve peer imports
// from this consumer's package root to model an ordinary installed consumer.
const consumerPeers={name:"consumer-peer-resolution",setup(build){
 build.onResolve({filter:/^(effect|@effect\/ui)(\/|$)/},args=>{
  if(args.pluginData?.consumerPeer)return
  return build.resolve(args.path,{kind:args.kind,resolveDir:import.meta.dirname,pluginData:{consumerPeer:true}})
 })
}}
const effect=await build({...options,entryPoints:["effect-app.ts"],plugins:[consumerPeers,...(fault?[faultPlugin]:[])]})
assert.ok(Object.keys(effect.metafile.inputs).includes("node_modules/effect-ui-route-tree/dist/effect-ui.js"))
for(const name of ["effect","@effect/ui"]){
 const inputs=Object.keys(effect.metafile.inputs).filter(path=>path.includes(`node_modules/${name}/`))
 assert.ok(inputs.length>0&&inputs.every(path=>path.startsWith(`node_modules/${name}/`)),`unexpected second instance of ${name}`)
}
const bundles={effect:effect.outputFiles[0].contents,tanstack:(await build({...options,entryPoints:["tanstack-app.tsx"]})).outputFiles[0].contents}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"})
const failures=[]
try{
 for(const scenario of cases){
  try{console.log(JSON.stringify(await run(scenario)))}catch(error){failures.push({scenario,error:String(error)});console.error(JSON.stringify(failures.at(-1)))}
 }
}finally{await browser.close()}
if(failures.length)process.exitCode=1

async function run(scenario){
 const {engine,name,dispatch,next}=scenario
 const gates=new Map(["/api/guard/1","/api/guard/2","/api/guard/3","/api/dispatch/1","/api/dispatch/2"].map(path=>[path,gate()]))
 const requests=[],closed=[],documents=[],errors=[]
 const homePath=dispatch?(next==="back"?"/?dispatch&parent":"/?dispatch"):"/"
 const markup='<!doctype html><meta charset="utf-8"><label>Parent draft<input></label>'+
  (engine==="effect"?'<nav><a href="/review">Open review</a> <a href="/notes">Open notes</a></nav><button id="refresh">Recheck</button>':'')+
  '<main></main><script type="module" src="/app.js"></script>'
 const server=createServer(async(req,res)=>{
  res.setHeader("cache-control","no-store")
  const path=new URL(req.url,"http://localhost").pathname
  if(path==="/favicon.ico")return res.writeHead(204).end()
  if(path==="/app.js")return res.writeHead(200,{"content-type":"text/javascript"}).end(bundles[engine])
  if(path.startsWith("/api/")){
   requests.push(path)
   const gate=gates.get(path)
   if(gate){
    res.once("close",()=>{if(!res.writableEnded){closed.push(path);gate.closed.resolve()}})
    gate.started.resolve()
    const body=await gate.release.promise
    const wrote=!res.destroyed
    if(wrote)res.end(body)
    gate.completed.resolve(wrote)
    return
   }
   return res.end(path==="/api/status"?"Status":path==="/api/review"?"Review":"Notes")
  }
  documents.push(req.url)
  return res.writeHead(200,{"content-type":"text/html"}).end(markup)
 })
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve))
 const origin=`http://127.0.0.1:${server.address().port}`,context=await browser.newContext(),page=await context.newPage()
 page.setDefaultTimeout(7000)
 page.on("pageerror",e=>errors.push(String(e)))
 const ready=async title=>{await page.getByRole("heading",{name:title,exact:true}).waitFor();await page.waitForFunction(title=>document.activeElement?.textContent===title,title)}
 const snapshot=()=>page.evaluate(()=>({index:navigation.currentEntry.index,entries:navigation.entries().map(e=>[e.key,e.url.slice(location.origin.length)])}))
 const events=key=>page.locator("main").evaluate((el,key)=>JSON.parse(el.dataset[key]??"[]"),key)
 const release=(path,value)=>{gates.get(path).release.resolve(value)}
 const started=path=>wait(gates.get(path).started.promise,`NOT_STARTED ${path}`)
 const canceled=path=>wait(gates.get(path).closed.promise,`NOT_CLOSED ${path}`)
 const report=()=>({engine,name,chrome:browser.version(),requests,closed,documents,errors})
 try{
  await page.goto(origin+homePath);await ready("Home")
  const home=await snapshot()
  await page.getByRole("textbox",{name:"Parent draft"}).fill("keep this draft")
  const draft=await page.getByRole("textbox",{name:"Parent draft"}).elementHandle()
  await page.getByRole("link",{name:"Open review"}).click();await page.waitForURL(origin+"/review");await started("/api/guard/1")
  const pending=await snapshot()
  assert.equal(pending.index,home.index+1);assert.deepEqual(pending.entries.slice(0,-1),home.entries)
  assert.equal(pending.entries.at(-1)[1],"/review")
  if(dispatch){release("/api/guard/1","redirect");await started("/api/dispatch/1");assert.deepEqual(await snapshot(),pending)}
  if(next!=="uncontested"){
   await page.getByRole("button",{name:"Recheck"}).click();await started("/api/guard/2")
   if(fault){
    // Let the obsolete cooperative dispatch settle while the new guard is held.
    release("/api/dispatch/1","allow");await ready("Status")
    const history=await snapshot()
    assert.fail(`OLD_DISPATCH_WROTE_HISTORY ${JSON.stringify({...report(),history,terminal:await events("terminal")})}`)
   }
   await canceled(dispatch?"/api/dispatch/1":"/api/guard/1")
   release(dispatch?"/api/dispatch/1":"/api/guard/1","redirect")
   assert.equal(await wait(gates.get(dispatch?"/api/dispatch/1":"/api/guard/1").completed.promise,"STALE_RESPONSE_NOT_SETTLED"),false)
   assert.deepEqual(await snapshot(),pending)
   if(next==="ready"){release("/api/guard/2","ready");await ready("Review");assert.deepEqual(await snapshot(),pending)}
   else {
    release("/api/guard/2","redirect")
    if(dispatch){await started("/api/dispatch/2");assert.deepEqual(await snapshot(),pending)}
    if(next==="back"){
     await page.goBack();await ready("Home");await canceled("/api/dispatch/2");release("/api/dispatch/2","allow")
     assert.equal(await wait(gates.get("/api/dispatch/2").completed.promise,"STALE_SECOND_DISPATCH_NOT_SETTLED"),false)
     assert.deepEqual(await snapshot(),{index:home.index,entries:pending.entries})
    }else{
     if(dispatch)release("/api/dispatch/2","allow")
     await ready("Status")
    }
   }
  }else{release("/api/dispatch/1","allow");await ready("Status")}
  const terminalHistory=await snapshot()
  const isStatus=next==="redirect"||next==="uncontested"
  if(isStatus){assert.equal(terminalHistory.index,pending.index);assert.deepEqual(terminalHistory.entries.slice(0,-1),home.entries);assert.deepEqual(terminalHistory.entries.at(-1),[pending.entries.at(-1)[0],"/status"])}
  const expected=dispatch?["/api/guard/1","/api/dispatch/1",...(next==="uncontested"?["/api/status"]:["/api/guard/2",...(next==="ready"?["/api/review"]:["/api/dispatch/2",...(next==="back"?[]:["/api/status"])])])]
   :["/api/guard/1","/api/guard/2",next==="ready"?"/api/review":"/api/status"]
  assert.deepEqual(requests,expected)
  const wantedClosed=next==="uncontested"?[]:[dispatch?"/api/dispatch/1":"/api/guard/1",...(next==="back"?["/api/dispatch/2"]:[])]
  assert.deepEqual(closed,wantedClosed)
  const receiptExpected=engine==="effect"?(next==="ready"?"Ready":"Abandoned"):"Settled"
  if(next!=="uncontested")await page.waitForFunction(receipt=>JSON.parse(document.querySelector("main").dataset.receipts??"[]").includes(receipt),receiptExpected)
  if(dispatch)await page.waitForFunction(count=>JSON.parse(document.querySelector("main").dataset.finalizers??"[]").length===count,next==="redirect"||next==="back"?2:1)
  const finalizers=await events("finalizers"),receipts=await events("receipts")
  if(dispatch)assert.deepEqual(finalizers,next==="redirect"||next==="back"?["1","2"]:["1"])
  if(next==="back"){
   // Held-out parent refresh: Forward must restore the exact review entry
   // and perform a fresh admission, with neither retired dispatch writing.
   await page.goForward();await started("/api/guard/3");assert.deepEqual(await snapshot(),pending)
   release("/api/guard/3","ready");await ready("Review");assert.deepEqual(await snapshot(),pending)
   assert.deepEqual(requests,[...expected,"/api/guard/3","/api/review"])
  }
  await page.goBack();await ready("Home")
  const back=await snapshot();assert.equal(back.index,home.index);assert.deepEqual(back.entries.slice(0,home.entries.length),home.entries)
  assert.equal(await draft.evaluate(node=>node===document.querySelector("input")&&node.value==="keep this draft"),true)
  assert.deepEqual(documents,[homePath]);assert.deepEqual(errors,[])
  const terminal=await events("terminal")
  assert.deepEqual(terminal,next==="back"?["Home","Home","Review","Home"]:["Home",isStatus?"Status":"Review","Home"])
  return {...report(),home,pending,terminalHistory,back,terminal,receipts,finalizers,draftPreserved:true}
 }catch(error){console.error(JSON.stringify({...report(),history:await snapshot().catch(()=>null),terminal:await events("terminal").catch(()=>null)}));throw error}
 finally{for(const gate of gates.values())gate.release.resolve("allow");await context.close();await new Promise(resolve=>server.close(resolve))}
}
