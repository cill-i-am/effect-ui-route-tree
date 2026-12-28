/** Synchronous value and layout helpers. No Effect runtime initialization. */
export type RouteIssue =
  | { readonly _tag: "NotFound"; readonly message: string }
  | { readonly _tag: "Forbidden"; readonly message: string }
  | { readonly _tag: "Unavailable"; readonly message: string }
  | { readonly _tag: "Redirect"; readonly to: string }
export const notFound = (message: string): Extract<RouteIssue, { _tag: "NotFound" }> => ({ _tag: "NotFound", message })
export const forbidden = (message: string): Extract<RouteIssue, { _tag: "Forbidden" }> => ({ _tag: "Forbidden", message })
export const unavailable = (message: string): Extract<RouteIssue, { _tag: "Unavailable" }> => ({ _tag: "Unavailable", message })
export const redirect = (to: string): Extract<RouteIssue, { _tag: "Redirect" }> => ({ _tag: "Redirect", to })

export interface Frame<A=unknown> {
  readonly id:string
  readonly key:string
  readonly value:A
}

/** Checks an origin-relative redirect path. The browser adapter strips the leading # for a hash base before calling this helper. */
export function isLocalRedirect(path:string):boolean {
 return path.startsWith("/")&&!path.startsWith("//")&&!/[\\\r\n\u0000-\u0020\u007f]/u.test(path)
}

/** Fold an already-admitted branch around its leaf or boundary. No rendering
 * runtime is required. The application provides stable layout keys. */
export function outlet<View>(
  frames:readonly Pick<Frame,"id"|"key">[],
  leaf:View,
  layouts:Readonly<Record<string,(frame:Pick<Frame,"id"|"key">,child:View)=>View>>
):View {
  return frames.reduceRight((child,frame)=>{
    // A missing registration passes the child through; a registered renderer
    // owns its result, including a meaningful null or undefined empty view.
    const render=Object.hasOwn(layouts,frame.id)?layouts[frame.id]:undefined
    return render===undefined?child:render.call(layouts,frame,child)
  },leaf)
}
