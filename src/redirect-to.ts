import type { Router } from "@effect/ui"
import { redirect } from "./present.js"

/** Print a typed target with the owning Effect UI codec, including its scoped base. */
export const redirectTo=<U extends Router.Routes>(routes:U,route:NoInfer<U["Type"]>):ReturnType<typeof redirect>=>
 redirect(routes.print(route))
