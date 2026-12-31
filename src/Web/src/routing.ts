import { useEffect, useState } from "react";
import { validUuid } from "./api/management";
export type Route = "/dashboard" | "/tasks" | "/calendar" | "/reminders" | "/users" | "/devices" | "/reports" | "/audit" | "/crypto" | "/login" | `/tasks/${string}` | "not-found";
export function routeFor(path: string): Route {
  if (path === "/") return "/dashboard";
  if (["/dashboard", "/tasks", "/calendar", "/reminders", "/users", "/devices", "/reports", "/audit", "/crypto", "/login"].includes(path)) return path as Route;
  return path.startsWith("/tasks/") && validUuid(path.slice(7)) ? `/tasks/${path.slice(7).toLowerCase()}` : "not-found";
}
export function useRoute() {
  const [route, setRoute] = useState<Route>(() => routeFor(window.location.pathname));
  useEffect(() => { const update = () => setRoute(routeFor(window.location.pathname)); window.addEventListener("popstate", update); return () => window.removeEventListener("popstate", update); }, []);
  function navigate(path: Exclude<Route, "not-found">) { window.history.pushState(null, "", path); setRoute(path); }
  return { route, navigate };
}
