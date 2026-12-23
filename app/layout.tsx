import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import AuthProvider from "../components/AuthProvider";
import ChatProvider from "../components/chat/ChatProvider";
import ArcadeProvider from "../components/arcade/ArcadeProvider";
import AppInstallee from "../components/AppInstallee";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** Site de test (branche dev) : posé au build par `npm run deploy:dev`. */
const SITE_TEST = process.env.NEXT_PUBLIC_SITE_TEST === "1";

export const metadata: Metadata = {
  title: SITE_TEST ? 'TEST · LudoTool' : 'LudoTool',
  description: "L'outil de l'équipe de la ludothèque",
  applicationName: 'LudoTool',
  // Le manifeste (app/manifest.ts) est lié automatiquement par Next.
  // iOS : sans ces balises, « Sur l'écran d'accueil » crée un simple favori
  // qui rouvre Safari. Avec, l'icône lance LudoTool en plein écran.
  appleWebApp: {
    capable: true,
    title: 'LudoTool',
    // « default » : texte de la barre d'état en noir, lisible sur la crème.
    // (« black-translucent » forcerait un texte blanc, illisible ici.)
    statusBarStyle: 'default',
  },
  other: {
    // Next n'émet que « mobile-web-app-capable » : les iOS antérieurs à 16.4
    // ne lisent pas le manifeste et ont besoin de cette balise Apple.
    'apple-mobile-web-app-capable': 'yes',
  },
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  // On laisse le zoom accessible : LudoTool affiche des références et des
  // codes-barres qu'on a parfois besoin d'agrandir.
  maximumScale: 5,
  viewportFit: 'cover' as const,
  themeColor: '#f5f0e6',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <AuthProvider><ArcadeProvider><ChatProvider>{children}</ChatProvider></ArcadeProvider></AuthProvider>
        <AppInstallee />
        {SITE_TEST && <div className="bandeau-test">Site de test</div>}
      </body>
    </html>
  );
}
