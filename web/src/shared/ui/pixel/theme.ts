import { useState } from "react";
import "./theme.css";

export type PixelTheme = "wave" | "loop";
const preference = "panelator.theme";

function initialTheme(): PixelTheme {
  try {
    return localStorage.getItem(preference) === "loop" ? "loop" : "wave";
  } catch {
    return "wave";
  }
}

export function usePixelTheme() {
  const [theme, select] = useState(initialTheme);
  function setTheme(next: PixelTheme) {
    select(next);
    try {
      localStorage.setItem(preference, next);
    } catch {
      // Settings remain usable in contexts that block storage.
    }
  }
  return [theme, setTheme] as const;
}
