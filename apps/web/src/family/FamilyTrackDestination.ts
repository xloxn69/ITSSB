import { createContext } from "react";

/** The tracking owner survives navigation between the trip, its settings, and its records. */
export const FamilyTrackDestination = createContext<"track" | "alert-settings" | "trip-records">("track");
