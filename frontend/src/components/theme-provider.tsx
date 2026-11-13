"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

/** The dark cinematic theme is the site default; the saved theme follows across routes. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
