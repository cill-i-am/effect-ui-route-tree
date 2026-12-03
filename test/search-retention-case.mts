import {Route,Router} from "@effect/ui"
import {Effect,Option,Queue,Schema,Stream} from "effect"
import {atRoute,data,define} from "effect-ui-route-tree"
import {shareRefreshableSection,type SectionOutcome} from "effect-ui-route-tree/effect-ui"

const check=(actual:unknown,expected:unknown)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(JSON.stringify({actual,expected}))}
const filter=Schema.Literals(["all","open"]).pipe(Schema.withDecodingDefaultKey(Effect.succeed("all" as const)))
const panel=Schema.Literals(["main","history"]).pipe(Schema.withDecodingDefaultKey(Effect.succeed("main" as const)))
const host=Route.union({List:Route.make("/project/:id/list",{params:{id:Schema.Int},search:{filter,edition:Schema.Int}}),Report:Route.make("/project/:id/report/:record",{params:{id:Schema.Int,record:Schema.String},search:{filter,edition:Schema.Int,panel}}),NotFound:Route.make("/*")})
const routes=host.subset(["List","Report"]),d=define<typeof routes.Type>(),reads:string[]=[]
const parent=d.fromDeps(undefined,"project",{deps:r=>r.params.id,load:id=>Effect.succeed(id)})
const report=define<typeof routes.cases.Report.Type>().fromDeps(parent,"report",{deps:r=>({record:r.params.record,edition:r.search.edition}),load:key=>Effect.sync(()=>{reads.push(`${key.record}:${key.edition}`);return key.edition})})
const toReport=(from:typeof routes.cases.List.Type,record:string,edition:number)=>routes.Report({params:{id:from.params.id,record},search:{filter:from.search.filter,edition}})
const list=routes.List({params:{id:7},search:{filter:"open",edition:9}}),destination=toReport(list,"A",2)
const select=routes.match({List:r=>atRoute(r,parent),Report:r=>atRoute(r,report)})
await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const router=yield* Router.Router,section=yield* shareRefreshableSection(routes,select),events=yield* Queue.unbounded<SectionOutcome<typeof routes.Type>>()
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
 yield* Queue.take(events)
 yield* router.push(destination);const first=yield* Queue.take(events)
 if(first._tag!=="Matched"||first.snapshot.location._tag!=="Report")throw Error("Expected report")
 check(first.snapshot.location.search,{filter:"open",edition:2,panel:"main"});check(data(first.snapshot,report),2)
 check(router.location().url,"/project/7/report/A?filter=open&edition=2")
 yield* router.back;yield* Queue.take(events);check(router.location().url,host.print(list))
 const defaultList=routes.List({params:{id:7},search:{edition:9}})
 yield* router.push(defaultList);yield* Queue.take(events)
 const defaultReport=toReport(defaultList,"B",3);yield* router.push(defaultReport);const second=yield* Queue.take(events)
 if(second._tag!=="Matched"||second.snapshot.location._tag!=="Report")throw Error("Expected second report")
 check(second.snapshot.location.search,{filter:"all",edition:3,panel:"main"});check(router.location().url,"/project/7/report/B?edition=3")
 yield* router.back;yield* Queue.take(events);check(router.location().url,"/project/7/list?edition=9")
 yield* router.navigate("/project/7/report/B?edition=bad");const invalid=yield* Queue.take(events)
 if(invalid._tag!=="Outside")throw Error("Malformed identity became a report")
 check(invalid.location.route._tag,"NotFound");check(reads,["A:2","B:3"])
 console.log(JSON.stringify({canonical:host.print(destination),defaultCanonical:host.print(defaultReport),back:host.print(defaultList),reads,invalid:invalid.location.route._tag}))
})).pipe(Effect.provide(Router.memory({routes:host,url:host.print(list)})),Effect.timeout("3 seconds")))

const language=Schema.Literals(["en","ga"]).pipe(Schema.withDecodingDefaultKey(Effect.succeed("en" as const)))
const archive=Route.union({Shelf:Route.make("/archive/:shelf",{params:{shelf:Schema.String},search:{language,draft:Schema.String}}),Entry:Route.make("/archive/:shelf/entry/:entry",{params:{shelf:Schema.String,entry:Schema.String},search:{language,revision:Schema.Int}}),NotFound:Route.make("/*")})
const entryLink=(from:typeof archive.cases.Shelf.Type,entry:string,revision:number)=>archive.Entry({params:{shelf:from.params.shelf,entry},search:{language:from.search.language,revision}})
const shelf=archive.Shelf({params:{shelf:"Été"},search:{language:"ga",draft:"old"}}),entry=entryLink(shelf,"new",4),defaultEntry=entryLink(archive.Shelf({params:{shelf:"Été"},search:{draft:"old"}}),"new",4)
check(archive.print(entry),"/archive/%C3%89t%C3%A9/entry/new?language=ga&revision=4");check(archive.print(defaultEntry),"/archive/%C3%89t%C3%A9/entry/new?revision=4")
const decoded=Option.getOrThrow(archive.parse(archive.print(defaultEntry)));if(decoded._tag!=="Entry")throw Error("Wrong holdout")
check(decoded.search,{language:"en",revision:4})
const malformed=Option.getOrThrow(archive.parse("/archive/west/entry/new?revision=bad"));check(malformed._tag,"NotFound")
const archiveFeature=archive.subset(["Shelf","Entry"]),ad=define<typeof archiveFeature.Type>()
const shelfNode=ad.fromDeps(undefined,"shelf",{deps:r=>r.params.shelf,load:shelf=>Effect.succeed(shelf)})
const entryNode=define<typeof archiveFeature.cases.Entry.Type>().fromDeps(shelfNode,"entry",{deps:r=>({name:r.params.entry,revision:r.search.revision}),load:k=>Effect.succeed(k.name+":"+k.revision)})
await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const router=yield* Router.Router,section=yield* shareRefreshableSection(archiveFeature,archiveFeature.match({Shelf:r=>atRoute(r,shelfNode),Entry:r=>atRoute(r,entryNode)})),events=yield* Queue.unbounded<SectionOutcome<typeof archiveFeature.Type>>()
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
 yield* Queue.take(events);yield* router.push(entry);const ready=yield* Queue.take(events)
 if(ready._tag!=="Matched"||ready.snapshot.location._tag!=="Entry")throw Error("Expected entry")
 check(ready.snapshot.location.search,{language:"ga",revision:4});check(data(ready.snapshot,entryNode),"new:4")
 yield* router.back;yield* Queue.take(events);check(router.location().url,archive.print(shelf))
 yield* router.navigate("/archive/west/entry/new?revision=bad");const outside=yield* Queue.take(events);check(outside._tag,"Outside")
})).pipe(Effect.provide(Router.memory({routes:archive,url:archive.print(shelf)})),Effect.timeout("3 seconds")))
console.log(JSON.stringify({holdout:archive.print(entry),default:archive.print(defaultEntry),back:archive.print(shelf),malformed:malformed._tag}))
function bad(){
 // @ts-expect-error a report identity must be explicitly numeric
 toReport(list,"A","9")
 // @ts-expect-error an unsupported inherited filter cannot be authored
 routes.Report({params:{id:7,record:"A"},search:{filter:"other",edition:2}})
}
void bad
