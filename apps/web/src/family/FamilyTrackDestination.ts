import { createContext } from "react";

/** The tracking owner survives navigation between the trip and its settings. */
export const FamilyTrackDestination = createContext<"track" | "alert-settings">("track");
