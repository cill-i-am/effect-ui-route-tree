import {Route} from "@effect/ui"
import {Context,Effect,Layer,Schema} from "effect"
import {atRoute,data,define,forbidden,type RouteSelection} from "effect-ui-route-tree"
import {withRouteResult} from "effect-ui-route-tree/server"

const routes=Route.union({
 Team:Route.make("/team/:id/edit",{params:{id:Schema.Int},search:{edition:Schema.Int}}),
 Archive:Route.make("/archive/:id/view",{params:{id:Schema.Int},search:{lang:Schema.Literals(["ga","en"])}})
})
type Team=typeof routes.cases.Team.Type
type Archive=typeof routes.cases.Archive.Type
class Catalog extends Context.Service<Catalog,{id:number}>()("Catalog"){}
class Detail extends Context.Service<Detail,{label:string}>()("Detail"){}
class External extends Context.Service<External,string>()("External"){}
const events:string[]=[]
const parent=define<typeof routes.Type>().provide(undefined,"catalog",{
 deps:r=>r.params.id,layer:id=>Layer.effect(Catalog,Effect.acquireRelease(Effect.sync(()=>{events.push("catalog+"+id);return {id}}),()=>Effect.sync(()=>events.push("catalog-"+id))))
})
const team=define<Team>()
const provider=team.provide(parent,"detail",{
 deps:r=>r.search.edition,
 beforeLoad:r=>Catalog.use(c=>c.id===r.params.id?Effect.void:Effect.fail(forbidden("wrong catalog"))),
 layer:edition=>Layer.effect(Detail,Catalog.use(c=>Effect.acquireRelease(Effect.sync(()=>{events.push("detail+"+edition);return {label:c.id+":"+edition}}),()=>Effect.sync(()=>events.push("detail-"+edition)))))
})
const leaf=team.fromDeps(provider,"team-leaf",{
 deps:r=>r.search.edition,
 beforeLoad:r=>Detail.use(d=>d.label.endsWith(":"+r.search.edition)?Effect.void:Effect.fail(forbidden("wrong detail"))),
 load:()=>Effect.gen(function*(){const a=yield* Catalog;const b=yield* Detail;return a.id+"/"+b.label})
})
const archive=define<Archive>()
const archiveProvider=archive.provide(parent,"archive-detail",{
 deps:r=>r.search.lang,
 layer:lang=>Layer.effect(Detail,Catalog.use(c=>Effect.succeed({label:c.id+":"+lang})))
})
const archiveLeaf=archive.fromDeps(archiveProvider,"archive-leaf",{
 deps:r=>r.search.lang,
 beforeLoad:r=>Detail.use(d=>d.label.endsWith(":"+r.search.lang)?Effect.void:Effect.fail(forbidden("wrong language"))),
 load:()=>Detail.useSync(d=>d.label)
})
const locate=routes.match({
 Team:r=>atRoute(r,leaf),
 Archive:r=>atRoute(r,archiveLeaf)
})
const t=routes.Team({params:{id:7},search:{edition:2}})
const a=routes.Archive({params:{id:8},search:{lang:"ga"}})
const closed:RouteSelection<Team,never>=atRoute(t,leaf)
const closedArchive:RouteSelection<Archive,never>=atRoute(a,archiveLeaf)
void [closed,closedArchive]

const wrong=team.fromDeps(provider,"external-leaf",{
 deps:r=>r.search.edition, beforeLoad:()=>External.useSync(()=>undefined), load:()=>Detail.useSync(d=>d.label)
})
const correctlyOpen:RouteSelection<Team,External>=atRoute(t,wrong)
// @ts-expect-error External is neither a Catalog nor a Detail service.
const wronglyClosed:RouteSelection<Team,never>=atRoute(t,wrong)
// @ts-expect-error The archive provider cannot parent a Team segment.
const wrongBranch=team.fromDeps(archiveProvider,"wrong",{deps:r=>r.search.edition,load:()=>Effect.void})
// @ts-expect-error A provider's own guard runs before the layer is built.
const selfGuardClosed:RouteSelection<Team,never>=atRoute(t,team.provide(parent,"self",{
 deps:r=>r.search.edition,beforeLoad:()=>Detail.useSync(()=>undefined),layer:()=>Layer.succeed(Detail,{label:"self"})
}))
void [correctlyOpen,wronglyClosed,wrongBranch,selfGuardClosed]
const values=await Effect.runPromise(Effect.forEach([t,a],r=>withRouteResult(r,locate,{timeout:500},out=>Effect.succeed(out._tag==="Ready"?
 [data(out.snapshot,leaf),data(out.snapshot,archiveLeaf)]:null))))
const actual=JSON.stringify({values,events})
console.log(actual)
if(actual!==JSON.stringify({values:[["7/7:2",null],[null,"8:ga"]],events:["catalog+7","detail+2","detail-2","catalog-7","catalog+8","catalog-8"]}))throw Error(actual)
