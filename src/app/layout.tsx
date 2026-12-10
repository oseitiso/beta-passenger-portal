import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SentryInit } from "@/components/SentryInit";
import { InstallPrompt } from "@/components/InstallPrompt";
import { Splash } from "@/components/Splash";
import { MobileNav } from "@/components/MobileNav";

export const metadata: Metadata = {
  title: "B-ETA — Live Buses",
  description: "Real-time bus tracking for Botswana",
  manifest: "/manifest.webmanifest",
  applicationName: "B-ETA",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: ["/icon-192.png"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "B-ETA",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: "#ea580c",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased bg-neutral-950 text-neutral-100">
        <Splash />
        <SentryInit />
        <InstallPrompt />
        {children}
        <MobileNav />
      </body>
    </html>
  );
}