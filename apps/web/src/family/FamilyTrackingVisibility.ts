import { createContext, useContext, useEffect, useState } from "react";

/** Retained Track content stops protected reads while another task is visible. */
export const FamilyTrackingVisibility = createContext(true);

export function useFamilyTrackingForeground() {
  const trackVisible = useContext(FamilyTrackingVisibility);
  const [foreground, setForeground] = useState(document.visibilityState !== "hidden");
  useEffect(() => {
    const changed = () => setForeground(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", changed);
    changed();
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  return trackVisible && foreground;
}
