import React from "react"
import {createRoot} from "react-dom/client"
import {createRootRoute,createRoute,createRouter,Link,Outlet,redirect,RouterProvider} from "@tanstack/react-router"

const main=document.querySelector("main")
if(!(main instanceof HTMLElement))throw Error("missing fixture UI")
const ledger=new Map<string,string[]>()
const record=(key:string,value:string)=>{const next=[...(ledger.get(key)??[]),value];ledger.set(key,next);main.dataset[key]=JSON.stringify(next)}
const read=async(path:string,signal:AbortSignal)=>{const response=await fetch(path,{signal});if(!response.ok)throw Error("fixture read failed");return response.text()}
function Heading({title}:{title:string}){
 const ref=React.useRef<HTMLHeadingElement>(null)
 React.useLayoutEffect(()=>{ref.current?.focus();record("terminal",title)},[title])
 return <h1 ref={ref} tabIndex={-1}>{title}</h1>
}
const root=createRootRoute({component:()=> <><nav><Link to="/review">Open review</Link>{" "}<Link to="/notes">Open notes</Link></nav><button id="refresh" onClick={()=>{void router.invalidate({sync:true}).then(()=>record("receipts","Settled"))}}>Recheck</button><Outlet/></>})
const home=createRoute({getParentRoute:()=>root,path:"/",component:()=> <Heading title="Home"/>})
let guards=0
const review=createRoute({getParentRoute:()=>root,path:"review",beforeLoad:async({abortController})=>{
 const reply=await read(`/api/guard/${++guards}`,abortController.signal)
 if(reply==="redirect")throw redirect({to:"/status",replace:true})
},loader:({abortController})=>read("/api/review",abortController.signal),component:()=> <Heading title={review.useLoaderData()}/>})
const status=createRoute({getParentRoute:()=>root,path:"status",loader:({abortController})=>read("/api/status",abortController.signal),component:()=> <Heading title={status.useLoaderData()}/>})
const notes=createRoute({getParentRoute:()=>root,path:"notes",loader:({abortController})=>read("/api/notes",abortController.signal),component:()=> <Heading title={notes.useLoaderData()}/>})
const router=createRouter({routeTree:root.addChildren([home,review,status,notes]),defaultPreload:false})
declare module "@tanstack/react-router"{interface Register{router:typeof router}}
createRoot(main).render(<RouterProvider router={router}/>)
