import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname,join,resolve} from "node:path"
import test from "node:test"
import {fileURLToPath} from "node:url"

test("the documented public preview key reuses decoded aliases and separates physical reads",()=>{
 const root=fileURLToPath(new URL("../",import.meta.url))
 const readme=readFileSync(join(root,"README.md"),"utf8")
 const code=readme.split("\n### Build a composite public read key\n")[1]?.match(/\n```ts\n([\s\S]*?)\n```/)?.[1]
 assert.ok(code,"Missing public read key recipe")
 const dir=mkdtempSync(join(root,"dist",".public-key-recipe-"))
 try{
  const file=join(dir,"survey-previews.mts")
  writeFileSync(file,code+"\n")
  const typescript=createRequire(import.meta.url).resolve("typescript/package.json")
  const tsc=resolve(dirname(typescript),JSON.parse(readFileSync(typescript,"utf8")).bin.tsc)
  for(const exact of [true,false]){
   const compiled=spawnSync(process.execPath,[tsc,"--ignoreConfig","--noEmit","--strict","--noUncheckedIndexedAccess",
    "--exactOptionalPropertyTypes",String(exact),"--skipLibCheck","false","--verbatimModuleSyntax","--target","ES2023",
    "--module","NodeNext","--moduleResolution","NodeNext",file],{cwd:dir,encoding:"utf8",timeout:5000})
   assert.equal(compiled.status,0,compiled.stdout+compiled.stderr)
  }
  const result=spawnSync(process.execPath,[join(root,"test/public-read-composite-http.mjs"),file],{cwd:dir,encoding:"utf8",timeout:8000})
  assert.equal(result.status,0,result.stdout+result.stderr)
  const [sample,ledger]=result.stdout.trim().split("\n").map(JSON.parse)
  assert.deepEqual(sample,["Été / v1 / ga","Été / v1 / ga","Été / v1 / en","Été / v2 / ga"])
  assert.equal(ledger.requests.length,5)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
