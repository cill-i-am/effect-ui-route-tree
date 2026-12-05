import {Route,Router} from "@effect/ui"
import {BrowserRouter} from "@effect/ui/html"
import {Effect,Stream} from "effect"
import {atRoute,data,define} from "effect-ui-route-tree"
import {redirectTo,shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

const routes=Route.union({Home:Route.make("/"),Review:Route.make("/review"),Status:Route.make("/status"),Notes:Route.make("/notes")})
const main=document.querySelector("main")
const refresh=document.querySelector("#refresh")
if(!(main instanceof HTMLElement)||!(refresh instanceof HTMLButtonElement))throw Error("missing fixture UI")
const ledger=new Map<string,string[]>()
const record=(key:string,value:string)=>{
 const next=[...(ledger.get(key)??[]),value];ledger.set(key,next);main.dataset[key]=JSON.stringify(next)
}
const read=(path:string)=>Effect.promise(async signal=>{
 const response=await fetch(path,{signal});if(!response.ok)throw Error("fixture read failed");return response.text()
})
let guards=0,dispatches=0
const shell=define<typeof routes.Type>().root("shell",()=>"shell",()=>Effect.void)
const review=define<typeof routes.cases.Review.Type>().child(shell,"review",()=>"review",()=>read("/api/review"),{
 beforeLoad:()=>Effect.suspend(()=>read(`/api/guard/${++guards}`).pipe(Effect.flatMap(reply=>reply==="redirect"?Effect.fail(redirectTo(routes,routes.Status())):Effect.void)))
})
const status=define<typeof routes.cases.Status.Type>().child(shell,"status",()=>"status",()=>read("/api/status"))
const notes=define<typeof routes.cases.Notes.Type>().child(shell,"notes",()=>"notes",()=>read("/api/notes"))
const select=routes.match({Home:r=>atRoute(r,shell),Review:r=>atRoute(r,review),Status:r=>atRoute(r,status),Notes:r=>atRoute(r,notes)})
const query=new URLSearchParams(location.search)
const dispatchMode=query.has("dispatch"),parentRecheck=query.has("parent")
Effect.runFork(Effect.scoped(Effect.gen(function*(){
 const native=yield* Router.Router
 const router:Router.Router={...native,navigate:(href,options)=>dispatchMode&&href==="/status"&&options?.replace===true
  ?Effect.suspend(()=>{const id=++dispatches;return read(`/api/dispatch/${id}`).pipe(Effect.andThen(native.navigate(href,options)),Effect.ensuring(Effect.sync(()=>record("finalizers",String(id)))) )})
  :native.navigate(href,options)}
 const section=yield* shareRefreshableSection(routes,select).pipe(Effect.provideService(Router.Router,router))
 const scope=yield* Effect.scope
 refresh.onclick=()=>{Effect.runFork(section.refresh(parentRecheck?shell.id:review.id,{timeout:"8 seconds"}).pipe(Effect.tap(receipt=>Effect.sync(()=>record("receipts",receipt))),Effect.forkIn(scope)))}
 yield* section.changes.pipe(Stream.runForEach(outcome=>Effect.sync(()=>{
  if(outcome._tag!=="Matched"||outcome.snapshot.boundary._tag==="Pending")return
  const snapshot=outcome.snapshot
  const title=snapshot.boundary._tag==="Failed"?`Failed ${snapshot.boundary.issue._tag}`:data(snapshot,review)??data(snapshot,status)??data(snapshot,notes)??"Home"
  const heading=document.createElement("h1");heading.tabIndex=-1;heading.textContent=title;main.replaceChildren(heading);heading.focus();record("terminal",title)
 })),Effect.provideService(Router.Router,router))
})).pipe(Effect.provide(BrowserRouter.layer({routes,focus:false}))))
