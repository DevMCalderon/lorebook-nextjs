import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { NavigationGuardProvider } from "@/components/navigation-guard";
import { SaveQueueProvider } from "@/components/save-queue-provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Lorebook",
    template: "%s - Lorebook",
  },
  description: "Manage your entries.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <SaveQueueProvider>
            <NavigationGuardProvider>
              <main>{children}</main>
            </NavigationGuardProvider>
          </SaveQueueProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
