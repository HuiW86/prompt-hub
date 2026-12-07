import { useEffect, useRef } from "react";

/** The pointer must rest this long on a row before the reader follows it,
 *  so a sweep across a list does not flicker the reading pane. */
export const hoverDelay = 90;

/** Returns `hover(id)(inside)` for EntryRow: entering schedules `show(id)`,
 *  leaving cancels it. */
export function useHoverIntent(show: (id: string) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (id: string) => (inside: boolean) => {
    clearTimeout(timer.current);
    if (inside) timer.current = setTimeout(() => show(id), hoverDelay);
  };
}
