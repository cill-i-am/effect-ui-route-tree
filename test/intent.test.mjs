import assert from "node:assert/strict"
import { test } from "node:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { TestClock } from "effect/testing"
import { makePublicRead, listenPublicIntent } from "../dist/intent.js"

test("speculation and navigation share one flight; default keeps no settled value", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const began = yield* Deferred.make()
    const grant = yield* Deferred.make()
    const starts = []
    const catalog = yield* makePublicRead(key => Effect.gen(function*() {
      starts.push(key)
      yield* Deferred.succeed(began, undefined)
      yield* Deferred.await(grant)
      return key + ":public"
    }))
    const speculation = yield* Effect.forkScoped(catalog.warm("a"), { startImmediately:true })
    yield* Deferred.await(began)
    const nav = yield* Effect.forkScoped(catalog.read("a"), { startImmediately:true })
    const other = yield* Effect.forkScoped(catalog.read("b"), { startImmediately:true })
    yield* Deferred.succeed(grant, undefined)
    assert.equal(yield* Fiber.join(nav), "a:public")
    assert.equal(yield* Fiber.join(other), "b:public")
    yield* Fiber.join(speculation)
    assert.deepEqual(starts, ["a","b"])
    yield* catalog.read("a")
    assert.deepEqual(starts, ["a","b","a"])
  })))
})

test("only successful reads survive for the opt-in freshness window", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    let attempts = 0
    const catalog = yield* makePublicRead(() => Effect.suspend(() =>
      ++attempts === 1 ? Effect.fail("temporary failure") : Effect.succeed(attempts)), {freshFor:"1 second"})
    yield* catalog.warm("x")
    assert.equal(yield* catalog.read("x"), 2)
    assert.equal(yield* catalog.read("x"), 2)
    yield* TestClock.adjust("1 second")
    assert.equal(yield* catalog.read("x"), 3)
  })).pipe(Effect.provide(TestClock.layer())))
})

test("leaving before the delay cancels the read; scope closure interrupts a started speculative read", async () => {
  let begins = 0, cleanups = 0
  const anchor = new EventTarget()
  const event = type => Effect.sync(() => anchor.dispatchEvent(new Event(type)))
  const warm = Effect.gen(function*() {
    begins++
    yield* Effect.never.pipe(Effect.ensuring(Effect.sync(()=>{ cleanups++ })))
  })
  await Effect.runPromise(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      yield* listenPublicIntent(anchor,warm)
      yield* event("focus")
      yield* TestClock.adjust("10 millis")
      yield* event("blur")
      yield* TestClock.adjust("80 millis")
      assert.equal(begins,0)
      yield* event("focus")
      yield* TestClock.adjust("60 millis")
      assert.equal(begins,1)
      yield* event("blur")
      yield* TestClock.adjust("60 millis")
      assert.equal(cleanups,0)
    }))
    assert.equal(cleanups,1)
    yield* event("focus")
    yield* TestClock.adjust("60 millis")
    assert.equal(begins,1)
  }).pipe(Effect.provide(TestClock.layer())))
})

test("primary touch bypasses the delay; non-primary touch does not start a read", async () => {
  const anchor = new EventTarget()
  const touch = isPrimary => Effect.sync(() =>
    anchor.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerType:"touch", isPrimary })))
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const began = yield* Deferred.make()
    const delay = "5 seconds"
    yield* listenPublicIntent(anchor, Deferred.succeed(began, undefined).pipe(Effect.asVoid), {delay})
    yield* touch(false)
    yield* TestClock.adjust(delay)
    assert.equal(yield* Deferred.isDone(began), false)
    yield* touch(true)
    yield* Deferred.await(began)
  })).pipe(Effect.provide(TestClock.layer()),Effect.timeout("2 seconds")))
})

test("shared public read is closed, not just empty, after owner disposal",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const scope=yield* Scope.make(),began=yield* Deferred.make();let reads=0,exits=0
 const publicRead=yield* Scope.provide(makePublicRead(()=>Effect.gen(function*(){
  reads++;yield* Deferred.succeed(began,undefined);return yield* Effect.never
 }).pipe(Effect.ensuring(Effect.sync(()=>{exits++})))),scope)
 const outside=yield* Effect.forkScoped(publicRead.read("public"));yield* Deferred.await(began)
 yield* Scope.close(scope,Exit.void)
 for(const result of [yield* Fiber.await(outside),yield* Effect.exit(publicRead.warm("late"))])assert.ok(Exit.isFailure(result)&&Cause.hasInterruptsOnly(result.cause))
 assert.equal(reads,1);assert.equal(exits,1)
})).pipe(Effect.timeout("2 seconds"))))

test("scroll-first links omit only touch press registration and remove every installed listener", async () => {
  const added=[],removed=[]
  const capture=opts=>typeof opts==="boolean"?opts:Boolean(opts?.capture)
  class Link extends EventTarget {
    addEventListener(name,fn,opts){added.push([name,fn,capture(opts)]);super.addEventListener(name,fn,opts)}
    removeEventListener(name,fn,opts){removed.push([name,fn,capture(opts)]);super.removeEventListener(name,fn,opts)}
  }
  const link=new Link()
  let warms=0
  await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
    yield* listenPublicIntent(link,Effect.sync(()=>{warms++}),{delay:"20 millis",warmOnTouchStart:false})
    link.dispatchEvent(Object.assign(new Event("pointerdown"),{pointerType:"touch",isPrimary:true}))
    yield* TestClock.adjust("40 millis")
    assert.equal(warms,0)
    link.dispatchEvent(new Event("focus"))
    yield* TestClock.adjust("40 millis")
    assert.equal(warms,1)
  })).pipe(Effect.provide(TestClock.layer())))
  assert.deepEqual(added.map(([name])=>name).sort(),["blur","focus","pointerenter","pointerleave"])
  assert.deepEqual(new Set(removed),new Set(added))
})
