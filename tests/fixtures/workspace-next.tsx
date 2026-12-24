/* eslint-disable @next/next/no-img-element -- The isolated fixture has no Next image optimizer. */
import type { AnchorHTMLAttributes, ImgHTMLAttributes, ReactNode } from "react";
export function usePathname() {
  return window.location.pathname;
}
export function useRouter() {
  return {
    push: (href: string) => window.location.assign(href),
    refresh: () => window.location.reload(),
    back: () => window.history.back(),
  };
}
export function useSearchParams() {
  return new URLSearchParams(window.location.search);
}
export function Link({
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { children?: ReactNode }) {
  return <a {...props}>{children}</a>;
}
export function Image({
  priority: _priority,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) {
  void _priority;
  return <img {...props} alt={props.alt ?? ""} />;
}
export default Link;
