import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname,join,resolve} from "node:path"
import {fileURLToPath} from "node:url"

const root=fileURLToPath(new URL("../",import.meta.url))
const typescript=createRequire(import.meta.url).resolve("typescript/package.json")
const tsc=resolve(dirname(typescript),JSON.parse(readFileSync(typescript,"utf8")).bin.tsc)

export function coldConsumer(body){
 const dir=mkdtempSync(join(root,"dist",".readme-consumer-"))
 try{
  writeFileSync(join(dir,"package.json"),JSON.stringify({name:"readme-consumer",private:true,type:"module"}))
  mkdirSync(join(dir,"node_modules"))
  symlinkSync(root,join(dir,"node_modules","effect-ui-route-tree"),"junction")
  const file=(name,text)=>{const path=join(dir,`${name}.mts`);writeFileSync(path,text);return path}
  const compile=(path,exact=true,...related)=>spawnSync(process.execPath,[tsc,"--ignoreConfig","--noEmit","--strict","--noUncheckedIndexedAccess",
   "--exactOptionalPropertyTypes",String(exact),"--skipLibCheck","--verbatimModuleSyntax","--target","ES2023",
   "--module","NodeNext","--moduleResolution","NodeNext",path,...related],{cwd:dir,encoding:"utf8"})
  body({file,compile,dir})
 }finally{rmSync(dir,{recursive:true,force:true})}
}
// Share one compiler program per mode for valid .mts modules in the same consumer.
// Expected type errors still compile alone so each diagnostic has a single source.
export function assertCompiles(compile,path,...related){
 for(const exact of [true,false]){
  const result=compile(path,exact,...related)
  assert.equal(result.status,0,result.stdout+result.stderr)
 }
}
