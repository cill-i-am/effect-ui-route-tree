import {Route} from "@effect/ui"
import {Context,Effect,Schema} from "effect"
import {atRoute,data,define,type RouteSelection,type Segment} from "effect-ui-route-tree"
import {withRouteResult} from "effect-ui-route-tree/server"

const params={id:Schema.Int}
const routes=Route.union({Invoice:Route.make("/invoices/:id",{params}),Order:Route.make("/orders/:id",{params})})
const invoice=define<typeof routes.cases.Invoice.Type>().fromDeps(undefined,"invoice",{deps:r=>r.params.id,load:id=>Effect.succeed(`invoice:${id}`)})
const order=define<typeof routes.cases.Order.Type>().fromDeps(undefined,"order",{deps:r=>r.params.id,load:id=>Effect.succeed(`order:${id}`)})
const select=routes.match({Invoice:r=>atRoute(r,invoice),Order:r=>atRoute(r,order)})
const values=await Effect.runPromise(Effect.forEach([routes.Invoice({params:{id:7}}),routes.Order({params:{id:7}})],location=>
 withRouteResult(location,select,{timeout:500},res=>Effect.succeed(res._tag==="Ready"?
  [data(res.snapshot,invoice),data(res.snapshot,order)]:null))))
console.log(JSON.stringify(values))

// Alternative definitions may have different accepted inputs but the actual
// caller must provide the intersection. Its inferred service requirements
// still include every possible selection.
class One extends Context.Service<One,string>()("One"){}
class Two extends Context.Service<Two,string>()("Two"){}
function compatible(flag:boolean,anyRoute:typeof routes.Type){
 const inv=routes.Invoice({params:{id:7}})
 const shared=define<typeof routes.Type>().root("shared",r=>String(r.params.id),()=>Effect.succeed("shared"))
 const narrow:RouteSelection<typeof inv,never>=atRoute(inv,shared)
 const explicit:RouteSelection<typeof inv,never>=atRoute<typeof inv,string,never>(inv,invoice)
 const either=atRoute(inv,flag?invoice:shared)
 const broad=atRoute(anyRoute,shared)
 // @ts-expect-error unrelated loader choices have no common admitted route
 atRoute(anyRoute,flag?invoice:order)
 // @ts-expect-error the selected definition may be the wrong sibling
 atRoute(inv,flag?invoice:order)
 const a=define<{a:string}>().root("a",r=>r.a,()=>Effect.succeed("a"))
 const b=define<{b:string}>().root("b",r=>r.b,()=>Effect.succeed("b"))
 const both=atRoute({a:"a",b:"b"},flag?a:b)
 const structural={id:"structural",parent:undefined,key:(r:{a:string})=>r.a,
  load:(r:{b:string})=>Effect.succeed(r.b)}
 // @ts-expect-error the load signature, not only the key, must accept the location
 atRoute({a:"a"},structural)
 const one=define<typeof inv>().root("one",()=>"",()=>One.useSync(x=>x))
 const two=define<typeof inv>().root("two",()=>"",()=>Two.useSync(x=>x))
 const dependent:RouteSelection<typeof inv,One|Two>=atRoute(inv,flag?one:two)
 // @ts-expect-error alternative loader still needs Two
 const missing:RouteSelection<typeof inv,One>=atRoute(inv,flag?one:two)
 return [narrow,explicit,either,broad,both,dependent,missing]
}
function generic<L,A,R>(location:L,segment:Segment<L,A,R>):RouteSelection<L,R>{return atRoute(location,segment)}
function explicitGeneric<L,A,R>(location:L,segment:Segment<L,A,R>):RouteSelection<L,R>{return atRoute<L,A,R>(location,segment)}
void [compatible,generic,explicitGeneric]
