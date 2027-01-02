import { useEffect, useState } from "react";
import { validUuid } from "./api/management";

export const staticRoutes = ["/dashboard", "/tasks", "/calendar", "/reminders", "/chats", "/obstacles", "/finance", "/reports", "/users", "/permissions", "/devices", "/audit", "/settings", "/crypto", "/login"] as const;
export type StaticRoute = typeof staticRoutes[number];
export type Route = StaticRoute | `/tasks/${string}` | "not-found";

export function routeFor(path: string): Route {
  if (path === "/") return "/dashboard";
  if ((staticRoutes as readonly string[]).includes(path)) return path as Route;
  return path.startsWith("/tasks/") && validUuid(path.slice(7)) ? `/tasks/${path.slice(7).toLowerCase()}` : "not-found";
}

const read = () => ({ route: routeFor(window.location.pathname), search: window.location.search });

/** Navigation target: a known route with an optional query string of non-sensitive view filters. */
export type Target = Exclude<Route, "not-found"> | `${Exclude<Route, "not-found">}?${string}`;

export function useRoute() {
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => setState(read());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  function navigate(target: Target, options: { replace?: boolean } = {}) {
    if (options.replace) window.history.replaceState(null, "", target); else window.history.pushState(null, "", target);
    setState(read());
    // Keep every mounted route consumer in sync when an in-app link changes
    // only the query string. Native history methods do not emit popstate.
    window.dispatchEvent(new PopStateEvent("popstate"));
    if (!options.replace) window.scrollTo({ top: 0 });
  }
  return { route: state.route, search: state.search, params: new URLSearchParams(state.search), navigate };
}

/** Left-click without modifiers: handle in-app, otherwise allow the browser default (new tab etc.). */
export function inApp(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; preventDefault: () => void }, go: () => void) {
  if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); go(); }
}
