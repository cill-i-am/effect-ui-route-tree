import type { RouteSelection, Segment } from "./core.js"

// Only the static protocol field names cross feature bundles. Neither a
// selection nor its location, service, or segment is stored in any registry.
export const selectedLocation=Symbol.for("effect-ui-route-tree/internal/v1/selected-location")
export const selectedSegment=Symbol.for("effect-ui-route-tree/internal/v1/selected-segment")

export function atRoute<L,A,R>(location:L,segment:Segment<NoInfer<L>,A,R,unknown>):RouteSelection<L,R>{
 return {[selectedLocation]:location,[selectedSegment]:segment}
}
