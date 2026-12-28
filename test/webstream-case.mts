import {Context,Deferred,Effect,Stream} from "effect"
import {data,define} from "effect-ui-route-tree"
import {acquireRouteResult,withRouteResult} from "effect-ui-route-tree/server"

const opened:string[]=[],closed:string[]=[],chunks:string[]=[]
const d=define<string>(),parent=d.fromDeps(undefined,"parent",{deps:id=>id,load:id=>Effect.acquireRelease(
 Effect.sync(()=>{opened.push(id);return {id,live:true}}),handle=>Effect.sync(()=>{handle.live=false;closed.push(handle.id)})
)})
const child=d.child(parent,"child",()=>"child",(_,handle)=>Effect.succeed(handle))
const controls=()=>({started:Deferred.makeUnsafe<void>(),permit:Deferred.makeUnsafe<void>()})
type Controls=ReturnType<typeof controls>
const makeBody=(id:string,control:Controls,fails=false)=>Stream.unwrap(Effect.gen(function*(){
 const result=yield* acquireRouteResult(id,()=>child,{timeout:500})
 if(result._tag!=="Ready")return yield* Effect.die(new Error(result._tag))
 const handle=data(result.snapshot,child)
 if(!handle)return yield* Effect.die(new Error("Missing frame"))
 const emit=(n:number)=>Effect.sync(()=>{if(!handle.live)throw new Error("Closed handle");const chunk=`${id}:${n}`;chunks.push(chunk);return chunk})
 return Stream.fromEffect(emit(1)).pipe(Stream.concat(Stream.fromEffect(Effect.gen(function*(){
  yield* Deferred.succeed(control.started,undefined);yield* Deferred.await(control.permit)
  return fails?yield* Effect.fail(new Error("producer failed")):yield* emit(2)
 }))))
}))
const body=(id:string,control:Controls,fails=false,signal?:AbortSignal)=>Stream.toReadableStreamWith(makeBody(id,control,fails),Context.empty(),{strategy:{highWaterMark:0},signal})
const check=(condition:unknown,message:string)=>{if(!condition)throw Error(message)}
const same=(actual:string[],expected:string[])=>check(
 actual.length===expected.length&&expected.every((value,index)=>value===actual[index]),JSON.stringify({actual,expected}))
const sameRead=(actual:ReadableStreamReadResult<string>,expected:ReadableStreamReadResult<string>)=>check(
 actual.done===expected.done&&actual.value===expected.value,JSON.stringify({actual,expected}))
const bounded=<A,>(promise:Promise<A>)=>Promise.race([promise,new Promise<never>((_,reject)=>{const timeout=setTimeout(()=>reject(Error("deadline")),1000);void promise.finally(()=>clearTimeout(timeout)).catch(()=>{})})])
const wait=(d:Deferred.Deferred<void>)=>Effect.runPromise(Deferred.await(d).pipe(Effect.timeout("1 second")))
const release=(d:Deferred.Deferred<void>)=>Effect.runPromise(Deferred.succeed(d,undefined))

const a=controls(),b=controls(),ra=body("A",a).getReader(),rb=body("B",b).getReader()
sameRead(await bounded(ra.read()),{done:false,value:"A:1"});sameRead(await bounded(rb.read()),{done:false,value:"B:1"})
const secondA=ra.read(),secondB=rb.read();await Promise.all([wait(a.started),wait(b.started)])
await bounded(ra.cancel());sameRead(await bounded(secondA),{done:true,value:undefined});same(closed,["A"])
await release(b.permit);sameRead(await bounded(secondB),{done:false,value:"B:2"});sameRead(await bounded(rb.read()),{done:true,value:undefined});same(closed,["A","B"])

const c=controls(),rc=body("C",c,true).getReader();sameRead(await bounded(rc.read()),{done:false,value:"C:1"})
const failure=rc.read().then(()=>"unexpected",e=>String(e));await wait(c.started);await release(c.permit)
check((await bounded(failure)).includes("producer failed"),"Producer failure lost");same(closed,["A","B","C"])

const dControl=controls(),abort=new AbortController(),rd=body("D",dControl,false,abort.signal).getReader()
sameRead(await bounded(rd.read()),{done:false,value:"D:1"});abort.abort();sameRead(await bounded(rd.read()),{done:true,value:undefined});same(closed,["A","B","C","D"])

const escaped=await Effect.runPromise(withRouteResult("E",()=>child,{timeout:500},result=>{
 if(result._tag!=="Ready")return Effect.die(new Error(result._tag))
 const handle=data(result.snapshot,child)
 if(!handle?.live||handle.id!=="E")return Effect.die(new Error("Expected live E handle"))
 return Effect.succeed(Stream.fromEffect(Effect.sync(()=>{if(!handle.live)throw Error("Closed handle");return handle.id})))
}))
const misuse=await bounded(Stream.toReadableStream(escaped).getReader().read().then(()=>"unexpected",e=>String(e)))
check(misuse.includes("Closed handle"),"Escaped stream unexpectedly live")
same(opened,["A","B","C","D","E"]);same(closed,opened);same(chunks,["A:1","B:1","B:2","C:1","D:1"])
console.log(JSON.stringify({opened,closed,chunks,failure:await failure,misuse}))
