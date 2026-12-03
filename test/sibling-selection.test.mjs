import assert from "node:assert/strict"
import test from "node:test"
import {spawnSync} from "node:child_process"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname,join,resolve} from "node:path"
import {fileURLToPath} from "node:url"

const root=fileURLToPath(new URL("../",import.meta.url))
const tscPackage=createRequire(import.meta.url).resolve("typescript/package.json")
const tsc=resolve(dirname(tscPackage),JSON.parse(readFileSync(tscPackage,"utf8")).bin.tsc)
const fixture=readFileSync(join(root,"test/sibling-selection-case.mts"),"utf8")
const basic=fixture.split("// Alternative definitions")[0]

function coldConsumer(body){
 const dir=mkdtempSync(join(root,"dist",".sibling-consumer-"))
 try{
  writeFileSync(join(dir,"package.json"),JSON.stringify({name:"sibling-consumer",private:true,type:"module"}))
  mkdirSync(join(dir,"node_modules"))
  symlinkSync(root,join(dir,"node_modules","effect-ui-route-tree"),"junction")
  const file=(name,code)=>{const path=join(dir,`${name}.mts`);writeFileSync(path,code);return path}
  const compile=(path,exact)=>spawnSync(process.execPath,[tsc,"--ignoreConfig","--noEmit","--strict","--noUncheckedIndexedAccess",
   "--exactOptionalPropertyTypes",String(exact),"--skipLibCheck","--verbatimModuleSyntax","--target","ES2023",
   "--module","NodeNext","--moduleResolution","NodeNext",path],{cwd:dir,encoding:"utf8"})
  body({file,compile,dir})
 }finally{rmSync(dir,{recursive:true,force:true})}
}

test("cold sibling selection errors name the conflicting route tags, not an internal parent",()=>coldConsumer(({file,compile,dir})=>{
  const positive=file("positive",basic)
  const swapped=basic.replace('Invoice:r=>atRoute(r,invoice),Order:r=>atRoute(r,order)','Invoice:r=>atRoute(r,order),Order:r=>atRoute(r,invoice)')
  assert.notEqual(swapped,basic)
  const negative=file("negative",swapped)
  for(const exact of [true,false]){
   const valid=compile(positive,exact)
   assert.equal(valid.status,0,valid.stdout+valid.stderr)
   const rejected=compile(negative,exact),diagnostic=rejected.stdout+rejected.stderr
   assert.notEqual(rejected.status,0)
   assert.equal((diagnostic.match(/error TS2345:/g)||[]).length,2,diagnostic)
   assert.equal((diagnostic.match(/property '_tag' has conflicting types/g)||[]).length,2,diagnostic)
   assert.doesNotMatch(diagnostic,/Types of property 'parent'|Consider adding 'undefined'/)
   assert.match(diagnostic,/"Invoice".*"Order"/s)
  }
  const result=spawnSync(process.execPath,[positive],{cwd:dir,encoding:"utf8",timeout:5000})
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.deepEqual(JSON.parse(result.stdout),[["invoice:7",null],[null,"order:7"]])
}))

test("holdout: alternative compatible segments preserve all service requirements and the existing explicit generic form",()=>coldConsumer(({file,compile})=>{
 const path=file("alternatives",fixture)
 for(const exact of [true,false]){
  const result=compile(path,exact)
  assert.equal(result.status,0,result.stdout+result.stderr)
 }
}))
