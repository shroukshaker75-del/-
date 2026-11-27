import type { Metadata } from "next";
import "@/app/globals.css";

export const metadata: Metadata = {
  title: "AI Marketing OS",
  description: "Your AI-powered marketing operating system.",
  icons: {
    icon: "/logo.png",
    apple: "/logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Apply persisted theme before paint (no flash). Light is default;
            a legacy "midnight" value falls back to the vibrant dark theme. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("amos-theme");if(t==="vibrant"){document.documentElement.dataset.theme="vibrant";}else if(t==="midnight"){document.documentElement.dataset.theme="vibrant";}}catch(e){}})();`,
          }}
        />
      </head>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
