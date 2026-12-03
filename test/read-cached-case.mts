import {Route} from "@effect/ui"
import {Cause,Deferred,Effect,Exit,Fiber,Option,Schema,SchemaGetter,Scope} from "effect"
import {TestClock} from "effect/testing"
import {makePublicRead} from "effect-ui-route-tree/intent"

const check=(condition:unknown,message:string)=>{if(!condition)throw new Error(message)}
const tag=<A,>(value:Option.Option<A>)=>Option.isSome(value)?{cached:value.value}:{cached:null}

const catalog=Route.union({Detail:Route.make("/catalog/:record",{params:{record:Schema.Int}})})
const target=catalog.Detail({params:{record:41}})
export const primary=()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const begun=yield* Deferred.make<void>(),complete=yield* Deferred.make<void>(),reads:number[]=[]
 const cache=yield* makePublicRead((id:number)=>Effect.gen(function*(){
  reads.push(id)
  if(reads.length===1){yield* Deferred.succeed(begun,undefined);yield* Deferred.await(complete)}
  return `public:${id}:${reads.length}`
 }),{capacity:8,freshFor:"1 minute"})
 const inspect:Effect.Effect<Option.Option<string>>=cache.readCached(target.params.record)
 function badKey(){
  // @ts-expect-error a numeric decoded key cannot be inspected as a string
  return cache.readCached("41")
 }
 void badKey
 const missingProbe=yield* inspect.pipe(Effect.forkScoped({startImmediately:true}))
 if(missingProbe.pollUnsafe()===undefined){yield* Deferred.succeed(complete,undefined);throw new Error("Missing inspection started a lookup")}
 const missing=tag(yield* Fiber.join(missingProbe))
 const warm=yield* cache.warm(target.params.record).pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(begun)
 const pendingProbe=yield* inspect.pipe(Effect.forkScoped({startImmediately:true}))
 const completedWithoutLookup=pendingProbe.pollUnsafe()!==undefined
 yield* Deferred.succeed(complete,undefined);yield* Fiber.join(warm)
 check(completedWithoutLookup,"Cached inspection awaited a pending lookup")
 const pending=tag(yield* Fiber.join(pendingProbe))
 const settled=tag(yield* inspect)
 yield* TestClock.adjust("1 minute")
 const expired=tag(yield* inspect),beforeSelected=[...reads]
 const selected=yield* cache.read(target.params.record)
 const negative=yield* cache.read(99).pipe(Effect.map(Option.some)) // ordinary read is not non-starting inspection
 const result={missing,pending,settled,expired,beforeSelected,selected,negative:tag(negative),reads}
 check(JSON.stringify(result)===JSON.stringify({missing:{cached:null},pending:{cached:null},settled:{cached:"public:41:1"},expired:{cached:null},beforeSelected:[41],selected:"public:41:2",negative:{cached:"public:99:3"},reads:[41,41,99]}),"cached inspection contract failed")
 return result
})).pipe(Effect.provide(TestClock.layer())))

const lang=Schema.Literals(["en","EN","ga","GA"]).pipe(Schema.decodeTo(Schema.Literals(["en","ga"]),{
 decode:SchemaGetter.transform(v=>v==="en"||v==="EN"?"en":"ga"),encode:SchemaGetter.transform(v=>v)
}))
const archive=Route.union({Detail:Route.make("/archive/:shelf",{params:{shelf:Schema.String},search:{language:lang}})})
const key=(r:typeof archive.Type)=>({shelf:r.params.shelf,language:r.search.language})
const first=Option.getOrThrow(archive.parse("/archive/%C3%89t%C3%A9?language=GA")),alias=archive.Detail({params:{shelf:"Été"},search:{language:"ga"}}),other=archive.Detail({params:{shelf:"Été"},search:{language:"en"}})
export const holdout=()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const owner=yield* Scope.make(),closing=yield* Deferred.make<void>(),permit=yield* Deferred.make<void>(),reads:string[]=[]
 const cache=yield* makePublicRead((value:ReturnType<typeof key>)=>Effect.sync(()=>{
  const label=`${value.shelf}:${value.language}`;reads.push(label);return label
 }),{capacity:1,freshFor:"1 minute"}).pipe(Scope.provide(owner))
 yield* cache.warm(key(first))
 const canonical=tag(yield* cache.readCached(key(alias))),distinct=tag(yield* cache.readCached(key(other)))
 yield* cache.warm(key(other))
 const evicted=tag(yield* cache.readCached(key(first))),retained=tag(yield* cache.readCached(key(other)))
 const prepared=cache.readCached(key(other))
 yield* Scope.addFinalizer(owner,Deferred.succeed(closing,undefined).pipe(Effect.andThen(Deferred.await(permit))))
 const close=yield* Scope.close(owner,Exit.void).pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(closing)
 const late=yield* Effect.exit(prepared)
 yield* Deferred.succeed(permit,undefined);yield* Fiber.join(close)
 check(Exit.isFailure(late)&&Cause.hasInterruptsOnly(late.cause),"closing owner must interrupt a prepared cached read")
 const result={canonical,distinct,evicted,retained,late:late._tag,reads}
 check(JSON.stringify(result)===JSON.stringify({canonical:{cached:"Été:ga"},distinct:{cached:null},evicted:{cached:null},retained:{cached:"Été:en"},late:"Failure",reads:["Été:ga","Été:en"]}),"decoded identity or owner contract failed")
 return result
})).pipe(Effect.timeout("3 seconds")))
