import {Route,Router} from "@effect/ui"
import {Effect,Option,Queue,Schema,Stream} from "effect"
import {atRoute,data,define} from "effect-ui-route-tree"
import {shareRefreshableSection,type SectionOutcome} from "effect-ui-route-tree/effect-ui"

const check=(actual:unknown,expected:unknown)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(JSON.stringify({actual,expected}))}
const filter=Schema.Literals(["open","all"]).pipe(Schema.withDecodingDefaultKey(Effect.succeed("all" as const)))
const routes=Route.union({
 Report:Route.make("/project/:id/report",{params:{id:Schema.Int},search:{filter,edition:Schema.Int}}),
 Review:Route.make("/project/:id/review",{params:{id:Schema.Int},search:{filter,language:Schema.Literals(["en","ga"])}})
})
type R=typeof routes.Type
type Report=typeof routes.cases.Report.Type
type Review=typeof routes.cases.Review.Type
const reportFilter=(r:Report,next:R["search"]["filter"])=>routes.Report({params:r.params,search:{filter:next,edition:r.search.edition}})
const reviewFilter=(r:Review,next:R["search"]["filter"])=>routes.Review({params:r.params,search:{filter:next,language:r.search.language}})
const change=(r:R,next:R["search"]["filter"])=>routes.match({Report:r=>reportFilter(r,next),Review:r=>reviewFilter(r,next)})(r)
const report=routes.Report({params:{id:7},search:{filter:"open",edition:9}})
const review=routes.Review({params:{id:7},search:{filter:"open",language:"ga"}})
// @ts-expect-error A review cannot supply the report's required edition.
const wrong=()=>reportFilter(review,"all")
void wrong
const d=define<R>(),opened:string[]=[],reads:string[]=[]
const parent=d.fromDeps(undefined,"project",{deps:r=>({id:r.params.id,filter:r.search.filter}),load:k=>Effect.sync(()=>{const v=k.id+":"+k.filter;opened.push(v);return v})})
const reportNode=define<Report>().fromDeps(parent,"report",{deps:r=>r.search.edition,load:(edition,owner)=>Effect.sync(()=>{const v=owner+":report:"+edition;reads.push(v);return v})})
const reviewNode=define<Review>().fromDeps(parent,"review",{deps:r=>r.search.language,load:(language,owner)=>Effect.sync(()=>{const v=owner+":review:"+language;reads.push(v);return v})})
await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const router=yield* Router.Router
 const section=yield* shareRefreshableSection(routes,routes.match({Report:r=>atRoute(r,reportNode),Review:r=>atRoute(r,reviewNode)}))
 const events=yield* Queue.unbounded<SectionOutcome<R>>()
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
 const values:(string|undefined)[]=[]
 const take=()=>Effect.gen(function*(){const e=yield* Queue.take(events);if(e._tag!=="Matched")throw Error("Outside");values.push(e.snapshot.location._tag==="Report"?data(e.snapshot,reportNode):data(e.snapshot,reviewNode))})
 yield* take()
 yield* router.push(change(report,"all"));yield* take();check(router.location().url,"/project/7/report?edition=9")
 yield* router.push(review);yield* take()
 yield* router.push(change(review,"all"));yield* take();check(router.location().url,"/project/7/review?language=ga")
 yield* router.back;yield* take();check(router.location().url,routes.print(review))
 check(values,["7:open:report:9","7:all:report:9","7:open:review:ga","7:all:review:ga","7:open:review:ga"])
 check(opened,["7:open","7:all","7:open","7:all","7:open"])
 console.log(JSON.stringify({values,opened,reads}))
})).pipe(Effect.provide(Router.memory({routes,url:routes.print(report)})),Effect.timeout("3 seconds")))

const archives=Route.union({
 Entry:Route.make("/archive/:shelf/entry/:name",{params:{shelf:Schema.String,name:Schema.String},search:{lang:Schema.Literals(["en","ga"]),revision:Schema.Int}}),
 Events:Route.make("/archive/:shelf/events",{params:{shelf:Schema.String},search:{lang:Schema.Literals(["en","ga"]),day:Schema.String}})
})
type A=typeof archives.Type
const setLang=(r:A,lang:A["search"]["lang"])=>archives.match({
 Entry:entry=>archives.Entry({params:entry.params,search:{lang,revision:entry.search.revision}}),
 Events:events=>archives.Events({params:events.params,search:{lang,day:events.search.day}})
})(r)
const entry=archives.Entry({params:{shelf:"Été",name:"東京"},search:{lang:"ga",revision:4}})
const events=archives.Events({params:{shelf:"Été"},search:{lang:"ga",day:"Mon"}})
for(const [source,expected] of [[entry,"/archive/%C3%89t%C3%A9/entry/%E6%9D%B1%E4%BA%AC?lang=en&revision=4"],[events,"/archive/%C3%89t%C3%A9/events?lang=en&day=Mon"]] as const){
 const next=setLang(source,"en")
 check(archives.print(next),expected)
 check(Option.getOrThrow(archives.parse(expected)),next)
}
console.log("archive link holdout passed")
