import * as Schema from "effect/Schema"

/** An opaque, one-use retry message. Serializable for an Effect UI model or command.
 * It identifies a failed attempt, not a route, user, or authorization. */
export const RetryTicket=Schema.TaggedStruct("RouteRetry",{id:Schema.String})
export type RetryTicket=typeof RetryTicket.Type
