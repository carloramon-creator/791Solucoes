import type { Metadata, Viewport } from "next";
import "./globals.css";
import { MainLayoutWrapper } from "@/components/MainLayoutWrapper";

export const metadata: Metadata = {
  title: "791 Soluções - Command Center",
  description: "Super Admin Global para 791glass e 791barber",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "791 Admin",
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#3b597b",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className="font-sans h-full antialiased"
    >
      <body className="h-[100dvh] bg-[#f8fafc] text-slate-900 overflow-hidden overscroll-none">
        <MainLayoutWrapper>{children}</MainLayoutWrapper>
      </body>
    </html>
  );
}
