import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Fiber,Queue,Stream} from "effect"
import {atRoute,define} from "effect-ui-route-tree"
import {redirectTo,shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

type Answer="ready"|"redirect"
type Command="review"|"shell"
type Outcome="ready"|"replace"|"back-forward"
const equal=(actual:unknown,expected:unknown)=>{
 if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(`Expected ${JSON.stringify(expected)}; got ${JSON.stringify(actual)}`)
}
// Finite event model from the user journey: select a child or ancestor,
// accept refresh while the old replacement is suspended, choose a current
// admission or replacement, and optionally traverse before it can commit.
// Each trace starts with fresh queues, observer, scopes, and memory history.
export const redirectTraces:readonly {command:Command;outcome:Outcome}[]=[
 {command:"review",outcome:"ready"},{command:"shell",outcome:"ready"},
 {command:"review",outcome:"replace"},{command:"shell",outcome:"replace"},
 {command:"review",outcome:"back-forward"},{command:"shell",outcome:"back-forward"}
]
export function runRedirectTrace({command,outcome}:typeof redirectTraces[number]){
 const routes=Route.union({Home:Route.make("/"),Review:Route.make("/review"),Status:Route.make("/status")})
 type Location=typeof routes.Type
 const reads:string[]=[],finalizers:number[]=[],writes:number[]=[]
 const program=Effect.scoped(Effect.gen(function*(){
  const native=yield* Router.Router
  const guards=yield* Queue.unbounded<{id:number;response:Deferred.Deferred<Answer>}>()
  const dispatches=yield* Queue.unbounded<{id:number;response:Deferred.Deferred<void>}>()
  const ended=yield* Queue.unbounded<number>()
  let guardId=0,dispatchId=0
  const shell=define<Location>().root("shell",()=>"shell",()=>Effect.void)
  const review=define<typeof routes.cases.Review.Type>().child(shell,"review",()=>"review",()=>Effect.sync(()=>reads.push("review")),{
   beforeLoad:()=>Effect.gen(function*(){
    const id=++guardId,response=yield* Deferred.make<Answer>()
    yield* Queue.offer(guards,{id,response})
    if((yield* Deferred.await(response))==="redirect")return yield* Effect.fail(redirectTo(routes,routes.Status()))
   })
  })
  const status=define<typeof routes.cases.Status.Type>().child(shell,"status",()=>"status",()=>Effect.sync(()=>reads.push("status")))
  const select=routes.match({Home:r=>atRoute(r,shell),Review:r=>atRoute(r,review),Status:r=>atRoute(r,status)})
  const router:Router.Router={...native,navigate:(href,options)=>href==="/status"&&options?.replace===true?Effect.gen(function*(){
   const id=++dispatchId,response=yield* Deferred.make<void>()
   return yield* Queue.offer(dispatches,{id,response}).pipe(Effect.andThen(Deferred.await(response)),
    Effect.tap(()=>Effect.sync(()=>writes.push(id))),Effect.andThen(native.navigate(href,options)),
    Effect.ensuring(Effect.sync(()=>finalizers.push(id)).pipe(Effect.andThen(Queue.offer(ended,id)))))
  }):native.navigate(href,options)}
  yield* Effect.gen(function*(){
   const section=yield* shareRefreshableSection(routes,select)
   const initial=yield* Deferred.make<void>()
   yield* section.changes.pipe(Stream.runForEach(event=>event._tag==="Matched"&&event.snapshot.boundary._tag==="Ready"
    ?Deferred.succeed(initial,undefined):Effect.void),Effect.forkScoped({startImmediately:true}))
   yield* Deferred.await(initial)
   const ready=()=>section.awaitVisit(native.location().seq,{timeout:500})
   equal(yield* ready(),"Ready")
   equal(yield* native.push(routes.Review()),"navigated")
   const first=yield* Queue.take(guards);equal(first.id,1)
   const entry=native.location().seq
   yield* Deferred.succeed(first.response,"redirect")
   const old=yield* Queue.take(dispatches);equal(old.id,1)
   // A rejected command is a separate, unchanged model transition.
   equal(yield* section.refresh("not-selected",{timeout:500}),"Rejected")
   equal(finalizers,[])
   const refresh=yield* section.refresh(command,{timeout:"2 seconds"}).pipe(Effect.forkScoped({startImmediately:true}))
   const current=yield* Queue.take(guards);equal(current.id,2)
   equal(yield* Queue.take(ended),1)
   yield* Deferred.succeed(old.response,undefined)
   equal(native.location().seq,entry);equal(native.location().route._tag,"Review");equal(writes,[]);equal(reads,[])
   if(outcome==="ready"){
    yield* Deferred.succeed(current.response,"ready")
    equal(yield* Fiber.join(refresh),"Ready");equal(native.location().seq,entry)
    equal(reads,["review"]);equal(finalizers,[1]);equal(writes,[])
   }else{
    yield* Deferred.succeed(current.response,"redirect")
    const next=yield* Queue.take(dispatches);equal(next.id,2)
    equal(native.location().seq,entry)
    if(outcome==="replace"){
     yield* Deferred.succeed(next.response,undefined)
     equal(yield* Queue.take(ended),2)
     equal(yield* Fiber.join(refresh),"Abandoned");equal(yield* ready(),"Ready")
     equal(native.location().route._tag,"Status");equal(native.location().action,"replace")
     equal(reads,["status"]);equal(writes,[2]);equal(finalizers,[1,2])
    }else{
     equal(yield* native.back,"navigated");equal(yield* ready(),"Ready")
     equal(yield* Queue.take(ended),2);yield* Deferred.succeed(next.response,undefined)
     equal(yield* Fiber.join(refresh),"Abandoned");equal(native.location().route._tag,"Home")
     equal(reads,[]);equal(writes,[]);equal(finalizers,[1,2])
     equal(yield* native.forward,"navigated")
     const restored=yield* Queue.take(guards);equal(restored.id,3)
     equal(native.location().route._tag,"Review")
     yield* Deferred.succeed(restored.response,"ready");equal(yield* ready(),"Ready")
     equal(reads,["review"]);equal(writes,[])
    }
   }
  }).pipe(Effect.provideService(Router.Router,router))
 }))
 return Effect.runPromise(program.pipe(Effect.provide(Router.memory({routes,url:"/"})),Effect.timeout("3 seconds")))
}
