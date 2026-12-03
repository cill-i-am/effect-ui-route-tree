import type { RouteSelection, Segment, SelectedServices } from "./core.js"

// Only the static protocol field names cross feature bundles. Neither a
// selection nor its location, service, or segment is stored in any registry.
export const selectedLocation=Symbol.for("effect-ui-route-tree/internal/v1/selected-location")
export const selectedSegment=Symbol.for("effect-ui-route-tree/internal/v1/selected-segment")

// A selected union must accept the location in every possible segment. Put
// this constraint on the location so a wrong sibling reports its conflicting
// tag, rather than a recursive mismatch in the segment's internal ancestry.
type LocationWitness<S> = S extends Segment<infer L,unknown,unknown,unknown>?(location:L)=>void:never
type AcceptedLocation<S> = LocationWitness<S> extends (location:infer L)=>void?L:never

export function atRoute<L,A,R,S extends Segment<never,A,R,unknown>=Segment<L,A,R,unknown>>(
 location:L&NoInfer<AcceptedLocation<S>>,segment:S
):RouteSelection<L,SelectedServices<S>>{
 // Keep the service witness from every alternative while storing the same
 // erased segment value that the runtime has always used.
 return {[selectedLocation]:location,[selectedSegment]:segment as Segment<never,unknown,SelectedServices<S>,unknown>}
}
