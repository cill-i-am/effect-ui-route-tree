/// <reference types="effect/ui/html/HtmlServerViteDocument" />
import { Route } from "@effect/ui"
import { Html, HtmlServer } from "effect/ui/html"
import { Effect, Option, Schema as S } from "effect"
import { HttpRouter, HttpServerResponse as Response } from "effect/http"
import { atRoute, data, define, forbidden, isLocalRedirect, notFound, redirect } from "effect-ui-route-tree"
import { withRouteResult } from "effect-ui-route-tree/server"
import { document } from "virtual:effect/ui/document"
import fixture from "../project-desk/public/records/41.json"

const params = {id:S.Int}
const routes = Route.union({
  Home:Route.make("/"), Latest:Route.make("/latest"),
  Project:Route.make("/projects/:id",{params}),
  Line:Route.make("/projects/:id/activity/entries/:line",{
    params:{...params,line:S.Int},search:{scope:S.optionalKey(S.Literal("team"))}
  }),
  Missing:Route.make("/*")
})
type Location = typeof routes.Type
type ProjectLocation = Extract<Location,{readonly _tag:"Project"|"Line"}>
const root=define<Location>().root("desk",()=>"",()=>Effect.void)
const Props=S.Struct({title:S.String,heading:S.String,summary:S.String})
const Page=Html.component({name:"DeskServerPage",props:Props,model:S.Struct({}),message:S.Never}).make({
  init:()=>({}),update:$=>$.model,view:h=>h.section(h.h1(h.props.title),h.h2(h.props.heading),h.p(h.props.summary))
})

// Request-local ledger makes acquisition/release observable without globals or
// serialized server handles. The bounded public fixture is the existing desk record.
function tree(ledger:{opened:number;closed:number}) {
  const project=define<ProjectLocation>().fromDeps(root,"project",{
    deps:route=>route.params.id,
    beforeLoad:route=>route.params.id>0?Effect.void:Effect.fail(forbidden("Project not available")),
    load:id=>id===fixture.id?Effect.acquireRelease(
      Effect.sync(()=>{ledger.opened++;return fixture}),
      ()=>Effect.sync(()=>{ledger.closed++})
    ):Effect.fail(notFound("Project not found"))
  })
  const line=define<typeof routes.cases.Line.Type>().child(project,"line",r=>r.params.line.toString(),(r,parent)=>{
    const item=parent.activity[r.params.line-1]
    return item===undefined?Effect.fail(notFound("Activity line not found")):Effect.succeed(item)
  })
  const latest=define<typeof routes.cases.Latest.Type>().child(root,"latest",()=>"",()=>Effect.fail(redirect("/projects/41")))
  const missing=define<typeof routes.cases.Missing.Type>().child(root,"missing",()=>"",()=>Effect.fail(notFound("Page not found")))
  return {project,line,select:routes.match({Home:r=>atRoute(r,root),Latest:r=>atRoute(r,latest),Project:r=>atRoute(r,project),Line:r=>atRoute(r,line),Missing:r=>atRoute(r,missing)})}
}

const render=(props:typeof Props.Type,status=200)=>HtmlServer.renderToHtml(Page,props,{static:true}).pipe(Effect.map(page=>({html:document(page),status})))
export default HttpRouter.add("GET","/*",request=>Effect.gen(function*(){
  const url=new URL(request.url,"http://localhost"),route=Option.getOrUndefined(routes.parse(url.pathname+url.search))
  if(!route)return Response.text("Invalid route",{status:404})
  const ledger={opened:0,closed:0},t=tree(ledger)
  const result=yield* withRouteResult(route,t.select,{timeout:"1 second"},(out):Effect.Effect<{html:string;status:number}|{redirect:string}>=>{
    if(out._tag==="Redirect")return Effect.succeed({redirect:out.to})
    if(out._tag!=="Ready"){
      const status=out._tag==="NotFound"?404:out._tag==="Forbidden"?403:out._tag==="TimedOut"?504:503
      return render({title:out._tag==="TimedOut"?"Timed out":out.message,heading:"Project desk",summary:""},status)
    }
    const project=data(out.snapshot,t.project),line=data(out.snapshot,t.line)
    return render({title:project?.title??"Project desk",heading:line!==undefined&&route._tag==="Line"?`${line} · ${route.search.scope??"public"}`:"Overview",summary:project?`Owner: ${project.owner}`:""})
  })
  if("redirect" in result)return isLocalRedirect(result.redirect)?Response.redirect(result.redirect,{status:302}):Response.text("Invalid redirect",{status:500})
  // The withRouteResult bracket has already closed the scope. Only buffered
  // HTML and detached counters cross the host boundary.
  return Response.text(result.html,{status:result.status,contentType:"text/html; charset=utf-8",headers:{"x-desk-opened":String(ledger.opened),"x-desk-closed":String(ledger.closed),"cache-control":"no-store"}})
}))
export const prerender:readonly string[]=[]
