import { useEffect, useState } from "react";
import { validUuid } from "./api/management";
export type Route = "/dashboard" | "/tasks" | "/calendar" | "/users" | "/devices" | "/reports" | "/crypto" | "/login" | `/tasks/${string}` | "not-found";
export function routeFor(path: string): Route {
  if (path === "/") return "/dashboard";
  if (["/dashboard", "/tasks", "/calendar", "/users", "/devices", "/reports", "/crypto", "/login"].includes(path)) return path as Route;
  return path.startsWith("/tasks/") && validUuid(path.slice(7)) ? path as Route : "not-found";
}
export function useRoute() {
  const [route, setRoute] = useState<Route>(() => routeFor(window.location.pathname));
  useEffect(() => { const update = () => setRoute(routeFor(window.location.pathname)); window.addEventListener("popstate", update); return () => window.removeEventListener("popstate", update); }, []);
  function navigate(path: Exclude<Route, "not-found">) { window.history.pushState(null, "", path); setRoute(path); }
  return { route, navigate };
}
