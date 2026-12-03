import {Route,Router} from "@effect/ui"
import {Effect,Option,Queue,Schema,Stream} from "effect"
import {atRoute,data,define} from "effect-ui-route-tree"
import {shareRefreshableSection,type SectionOutcome} from "effect-ui-route-tree/effect-ui"

const check=(actual:unknown,expected:unknown)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(JSON.stringify({actual,expected}))}
for(const nested of [false,true]){
 const path=nested?"/archive/:id/docs":"/project/:id/files",idSchema=nested?Schema.String:Schema.Int,id=nested?"west":7
 const host=Route.union({Files:Route.make(`${path}/*`,{params:{id:idSchema}}),Index:Route.make(`${path}/index`,{params:{id:idSchema}}),NotFound:Route.make("/*")})
 const feature=host.subset(["Files","Index"]),d=define<typeof feature.Type>(),owners:string[]=[],reads:string[]=[],indexReads:string[]=[]
 const parent=d.fromDeps(undefined,"owner",{deps:r=>r.params.id,load:id=>Effect.sync(()=>{owners.push(String(id));return id})})
 const files=define<typeof feature.cases.Files.Type>().fromDeps(parent,"file",{deps:r=>r.params["*"],load:(suffix,owner)=>Effect.sync(()=>{reads.push(suffix);return `${owner}:${suffix}`})})
 const index=define<typeof feature.cases.Index.Type>().fromDeps(parent,"index",{deps:r=>r.params.id,load:id=>Effect.sync(()=>{indexReads.push(String(id));return "index"})})
 const root=host.print(host.Files({params:{id,"*":""}})),select=feature.match({Files:r=>atRoute(r,files),Index:r=>atRoute(r,index)})
 const file=(suffix:string)=>host.Files({params:{id,"*":suffix}})
 const unicode=nested?"文書/Été":"Été/日",canonical=host.print(file(unicode))
 const decoded=Option.getOrThrow(host.parse(canonical));check(decoded,file(unicode));check(host.print(file("")),root)
 check(Option.getOrThrow(host.parse(root+"/")),file(""));check(Option.getOrThrow(host.parse(root+"/a%2Fb")),file("a/b"))
 check(Option.getOrThrow(host.parse(root+"/a//b")),file("a//b"));check(Option.getOrThrow(host.parse(root+"/a/")),file("a"))
 check(Option.isNone(host.parse(root+"/%ZZ")),true)
 const indexRoute=Option.getOrThrow(host.parse(root+"/index"));check(indexRoute._tag,"Index")
 // The printer canonicalizes trailing slashes; encoded terminal slash is not
 // a lossless independent component of a rest-string identity.
 const terminal=Option.getOrThrow(host.parse(root+"/a%2F"));if(terminal._tag!=="Files")throw Error("Expected splat")
 check(terminal.params["*"],"a/");check(Option.getOrThrow(host.parse(host.print(terminal))),file("a"))
 await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,section=yield* shareRefreshableSection(feature,select),events=yield* Queue.unbounded<SectionOutcome<typeof feature.Type>>()
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
  const take=()=>Effect.gen(function*(){const e=yield* Queue.take(events);if(e._tag!=="Matched")throw Error("Expected matching feature");return e.snapshot})
  check(data(yield* take(),files),`${id}:`)
  yield* router.navigate(canonical);check(data(yield* take(),files),`${id}:${unicode}`)
  yield* router.navigate(root+"/a%2Fb");check(data(yield* take(),files),`${id}:a/b`)
  yield* router.navigate(root+"/index");const sibling=yield* take();check(data(sibling,files),undefined);check(data(sibling,index),"index");check(data(sibling,parent),id)
  yield* router.back;check(data(yield* take(),files),`${id}:a/b`)
  check(reads,["",unicode,"a/b","a/b"]);check(indexReads,[String(id)]);check(owners,[String(id)])
  const wrong=host.Files({params:{id,"*":"index"}});check(Option.getOrThrow(host.parse(host.print(wrong)))._tag,"Index")
  console.log(JSON.stringify({nested,root,canonical,reads,indexReads,owners,encodedSlash:terminal.params["*"],terminalReprint:host.print(terminal),wrongSiblingTag:"Index",malformed:"None"}))
 })).pipe(Effect.provide(Router.memory({routes:host,url:root})),Effect.timeout("3 seconds")))
 function negative(){
  // @ts-expect-error a literal sibling cannot be selected as a file loader
  atRoute(feature.Index({params:{id}}),files)
  // @ts-expect-error splat parameter is a decoded string, not an array
  host.Files({params:{id,"*": ["a","b"]}})
 }
 void negative
}
