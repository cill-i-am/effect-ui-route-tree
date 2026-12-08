import assert from "node:assert/strict"
import {createServer} from "node:http"
import {pathToFileURL} from "node:url"
import {Effect} from "effect"

const {readPreviews}=await import(pathToFileURL(process.argv[2]).href)
const requests=[]
const server=createServer((req,res)=>{
 const url=new URL(req.url,"http://127.0.0.1")
 if(url.pathname!=="/preview"||req.method!=="GET")return res.writeHead(404).end()
 const key=["shelf","revision","locale"].map(name=>url.searchParams.get(name))
 requests.push(key)
 res.writeHead(200,{"Cache-Control":"no-store"}).end(JSON.stringify(key))
})
try{
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)})
 const origin=`http://127.0.0.1:${server.address().port}`
 const load=key=>Effect.tryPromise({try:async signal=>{
  const query=new URLSearchParams(key)
  const response=await fetch(`${origin}/preview?${query}`,{signal,cache:"no-store"})
  if(!response.ok)throw Error(`Unexpected preview status ${response.status}`)
  return response.text()
 },catch:cause=>new Error("Public preview GET failed",{cause})})
 const run=paths=>Effect.runPromise(readPreviews(paths,load).pipe(Effect.timeout("3 seconds")))
 const primary=await run(["/surveys/%C3%89t%C3%A9/v1?locale=ga","/surveys/Été/%76%31?locale=ga",
  "/surveys/Été/v1?locale=en","/surveys/Été/v2?locale=ga"])
 const collision=await run(["/surveys/coast%3Awest/v1?locale=ga","/surveys/coast/west%3Av1?locale=ga"])
 const expectedPrimary=[["Été","v1","ga"],["Été","v1","ga"],["Été","v1","en"],["Été","v2","ga"]]
 const expectedCollision=[["coast:west","v1","ga"],["coast","west:v1","ga"]]
 const actual={primary:primary.map(JSON.parse),collision:collision.map(JSON.parse),requests}
 console.log(JSON.stringify(actual))
 assert.deepEqual(actual.primary,expectedPrimary,"PUBLIC_CACHE_PRIMARY_VARIANT_MISMATCH")
 assert.deepEqual(actual.collision,expectedCollision,"PUBLIC_CACHE_KEY_COLLISION")
 assert.deepEqual(requests,[...expectedPrimary.filter((_,index)=>index!==1),...expectedCollision],"PUBLIC_CACHE_HTTP_COUNT_OR_IDENTITY")
}finally{
 await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
}
