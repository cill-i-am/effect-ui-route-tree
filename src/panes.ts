import { Router } from "@effect/ui"
import { Effect, type Scope } from "effect"

/** Host-owned projection for a changing vertical list. Coordinates are content-space
 * pixels from the scroll origin, not viewport coordinates or array indexes.
 * Keep both callbacks synchronous and return undefined for an absent row. */
export interface PaneRowAnchor {
 readonly capture:(scrollTop:number)=>{readonly key:string;readonly start:number}|undefined
 readonly locate:(key:string)=>number|undefined
}
type Position=readonly [x:number,y:number,row?:{readonly key:string;readonly inside:number}]

/** A capacity-bounded history of *pane positions*, not a history implementation.
 * No window scroll/focus, route data, storage, history.state, navigation or ARIA. */
export interface PaneRestoration {
 readonly bind:(element:HTMLElement,name:string,options?:{
  /** Opt into delayed restoration: the inner content can grow or the viewport can shrink. */
  readonly content?:Element|null
  /** Also restore this entry on a host-observed history traversal, e.g. fragment-only Back/Forward. */
  readonly restore?:boolean
  /** Optional stable row identity; physical x/y are always saved as a fallback. */
  readonly rowAnchor?:PaneRowAnchor
 })=>Effect.Effect<void,never,Router.Router|Scope.Scope>
}
const nativeKey=(doc:Document|undefined)=>(doc?.defaultView as {navigation?:{currentEntry?:{key?:string}|null}}|null|undefined)?.navigation?.currentEntry?.key

export const makePaneRestoration=(options:{
 readonly capacity?:number
 /** Stable per browser history entry, including across Back/Forward. NOT an href or navigation sequence. */
 readonly entryKey?:()=>string|undefined
}={}):Effect.Effect<PaneRestoration,never,Scope.Scope>=>Effect.gen(function*(){
 const capacity=options.capacity??128
 if(!Number.isSafeInteger(capacity)||capacity<1)throw new RangeError("Expected a positive integer pane position capacity")
 const positions=new Map<string,Position>()
 let alive=true
 yield* Effect.addFinalizer(()=>Effect.sync(()=>{alive=false;positions.clear()}))
 const remember=(slot:string,xy:Position)=>{
  positions.delete(slot);positions.set(slot,xy)
  if(positions.size>capacity)positions.delete(positions.keys().next().value!)
 }
 const bind:PaneRestoration["bind"]=(element,name,{content,restore:hostTraversal,rowAnchor}:Parameters<PaneRestoration["bind"]>[2]={})=>Effect.gen(function*(){
  // BrowserRouter can be hosted in another window. Never borrow the module's
  // history key for an embedded/detached pane; explicit host keys still win.
  const doc=element.ownerDocument,key=options.entryKey??(()=>nativeKey(doc))
  const router=yield* Router.Router,location=router.location(),entry=key()
  // Without an entry identity, do nothing. Two visits to the same href can differ.
  if(!alive||!entry||!name||doc&&(element===doc.body||element===doc.documentElement||element===doc.scrollingElement))return
  yield* Effect.acquireRelease(Effect.sync(()=>{
   const slot=JSON.stringify([entry,name]),current=()=>alive&&location.seq===router.location().seq&&entry===key()
   const pop=location.action==="pop"||hostTraversal===true,cached=pop?positions.get(slot):undefined
   const position=():Position=>{
    const x=element.scrollLeft,y=element.scrollTop,row=rowAnchor?.capture(y)
    return row&&typeof row.key==="string"&&row.key.length&&typeof row.start==="number"&&Number.isFinite(y-row.start)
      ?[x,y,{key:row.key,inside:y-row.start}]:[x,y]
   }
   // A retained element can enter at nonzero x/y without emitting any scroll.
   // Observe the initial position once. A pop miss (e.g. eviction) remains
   // a miss; a remount must not clobber an existing or delayed target.
   if(!pop&&current()&&!positions.has(slot))remember(slot,position())
   let observer:ResizeObserver|undefined,waiting=cached!==undefined,edgePosition:readonly [number,number]|undefined
   const stop=()=>{waiting=false;observer?.disconnect();observer=undefined}
   const save=()=>{
    if(!current()){stop();return}
    // Scrolling to the nearest feasible edge must not change the logical
    // anchor to whichever different row now happens to appear at the top.
    if(edgePosition&&element.scrollLeft===edgePosition[0]&&element.scrollTop===edgePosition[1])return
    edgePosition=undefined;stop();remember(slot,position())
   }
   const restore=()=>{
    if(!waiting||!cached)return
    if(!current()){stop();return}
    const [x,original,row]=cached
    const start=row&&rowAnchor?rowAnchor.locate(row.key):undefined
    const projected=typeof start==="number"&&row?start+row.inside:NaN
    const located=Number.isFinite(projected),limit=element.scrollHeight-element.clientHeight
    // If the row begins in the final, already scrollable viewport, align it
    // as closely as the viewport permits. An unrendered row beyond measured
    // content still waits for growth; raw pixel restoration is unchanged.
    const edge=located&&typeof start==="number"&&limit>0&&start>=limit&&start<element.scrollHeight&&projected>limit
    const y=edge?limit:located?projected:original
    if(Math.abs(x)>element.scrollWidth-element.clientWidth+1||Math.abs(y)>limit+1)return
    if(edge)edgePosition=[x,y]
    stop();remember(slot,row?(located?[x,y,row]:[x,y]):cached);element.scrollTo({left:x,top:y,behavior:"instant"})
   }
   const intent=["pointerdown","touchstart","wheel","keydown"] as const
   const dispose=()=>{stop();element.removeEventListener("scroll",save);for(const event of intent)element.removeEventListener(event,stop)}
   try{
    element.addEventListener("scroll",save,{passive:true})
    if(waiting){
     for(const event of intent)element.addEventListener(event,stop,{passive:true})
     restore()
     if(waiting&&content&&typeof ResizeObserver!=="undefined"){
      // The scroll range depends on both boxes. A split can shrink around
      // a constant-size canvas without delivering a content resize.
      observer=new ResizeObserver(restore);observer.observe(content)
      if(element!==content)observer.observe(element)
     }
     else if(waiting)stop()
    }
    return dispose
   }catch(error){
    dispose()
    throw error
   }
  }),dispose=>Effect.sync(dispose))
 })
 return {bind}
})
