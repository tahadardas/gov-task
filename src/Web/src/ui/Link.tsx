import { createContext, useContext, type AnchorHTMLAttributes, type ReactNode } from "react";
import { inApp, type Target } from "../routing";

const NavContext = createContext<(target: Target) => void>(target => { window.location.assign(target); });
export const NavProvider = NavContext.Provider;
export const useNavigate = () => useContext(NavContext);

export function Link({ to, children, onNavigate, ...rest }: { to: Target; children: ReactNode; onNavigate?: () => void } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const navigate = useNavigate();
  return <a {...rest} href={to} onClick={event => { rest.onClick?.(event); if (!event.defaultPrevented) inApp(event, () => { navigate(to); onNavigate?.(); }); }}>{children}</a>;
}
