import * as Option from "effect/Option"
import type { Segment, Snapshot } from "./core.js"
import type { Frame } from "./present.js"

// Metadata is local to each frame, not a registry. A plain DTO remains useful for layout,
// but cloning/serializing it cannot attest which typed segment produced its value.
const frameOwner=Symbol.for("effect-ui-route-tree/internal/v1/frame-owner")
type OwnedFrame=Frame & {readonly [frameOwner]:object}
type FrameSource = Segment<never,unknown,unknown,unknown>
type Loaded<S> = S extends Segment<never,infer A,unknown,unknown> ? A : never
export function ownFrame(node:{readonly id:string},key:string,value:unknown):OwnedFrame {
 // The same envelope reaches external renderers and the next retained child.
 // Only the envelope is ours: never freeze the loader’s value or service.
 return Object.freeze(Object.defineProperty({id:node.id,key,value},frameOwner,{value:node})) as OwnedFrame
}

// Only producer-owned frames are eligible, including when their loader returned void.
function frameOf<L,A,R>(snapshot:Snapshot<unknown>,segment:Segment<L,A,R,unknown>):Frame<A>|undefined {
  return snapshot.frames.find(frame=>(frame as Partial<OwnedFrame>)[frameOwner]===segment) as Frame<A>|undefined
}
/** Locate this exact admitted segment in this snapshot, independently of its loaded value. */
export function matchFrame<L,A,R>(snapshot:Snapshot<unknown>,segment:Segment<L,A,R,unknown>):Option.Option<Frame<A>>
export function matchFrame<S extends FrameSource>(snapshot:Snapshot<unknown>,segment:S):Option.Option<Frame<Loaded<S>>>
export function matchFrame(snapshot:Snapshot<unknown>,segment:FrameSource):Option.Option<Frame<unknown>> {
  return Option.fromNullishOr(frameOf(snapshot,segment))
}
export function data<L,A,R>(snapshot:Snapshot<unknown>,segment:Segment<L,A,R,unknown>):A|undefined
export function data<S extends FrameSource>(snapshot:Snapshot<unknown>,segment:S):Loaded<S>|undefined
export function data(snapshot:Snapshot<unknown>,segment:FrameSource):unknown {
  return frameOf(snapshot,segment)?.value
}
