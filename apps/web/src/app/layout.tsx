import type { Metadata } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import "./globals.css";
import Providers from "@/components/Providers";
import ConditionalNavbar from "@/components/ui/ConditionalNavbar";
import BottomNav from "@/components/mobile/BottomNav";
import MainWrapper from "@/components/mobile/MainWrapper";
import { getPublicOrigin } from "@/lib/publicOrigin";
import { headers } from "next/headers";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
});

const playfair = Playfair_Display({
  subsets: ["latin", "cyrillic"],
  variable: "--font-playfair",
  weight: ["400", "500", "600", "700", "800", "900"],
});

// Read at request time: Docker builds do not know the eventual production domain.
export async function generateMetadata(): Promise<Metadata> {
  await headers();
  const origin = getPublicOrigin();
  const images = origin ? [{ url: new URL("/api/og?page=connect", origin).toString(), width: 1200, height: 630, alt: "TZ.Connect" }] : [];
  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title: "TZ Connect — мессенджер",
    description: "Мессенджер для общения, сообществ и совместной работы.",
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "48x48" },
        { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
        { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      ],
      apple: "/apple-touch-icon.png",
    },
    openGraph: {
      type: "website", siteName: "TZ Connect", title: "TZ Connect — мессенджер",
      description: "Мессенджер для общения, сообществ и совместной работы.",
      ...(origin ? { url: origin } : {}), images,
    },
    twitter: { card: "summary_large_image", title: "TZ Connect — мессенджер", description: "Мессенджер для общения, сообществ и совместной работы.", images },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  /* FIX-CSP: nonce выдаёт middleware на каждый ответ (см. src/middleware.ts).
     Без него встроенный скрипт темы пришлось бы разрешать через 'unsafe-inline',
     а это разрешает и любой чужой встроенный скрипт. */
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="ru" className="dark" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
        {/* Anti-flash: apply saved theme (dark/light/mono/mono-lite) AND light variant (warm) before first paint */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: `
          (function(){
            var d = document.documentElement;
            var t = localStorage.getItem('trioz-theme') || 'dark';
            t = (t === 'mono' || t === 'mono-lite') ? 'mono' : 'dark';
            d.classList.toggle('dark', t === 'dark' || t === 'mono');
            d.classList.toggle('light', t === 'light' || t === 'mono-lite');
            d.classList.toggle('mono', t === 'mono');
            d.classList.toggle('mono-lite', t === 'mono-lite');
            d.classList.toggle('warm', localStorage.getItem('tz-connect-light-variant') === 'warm' && t === 'light');
            /* FIX-B6: помечаем Electron-оболочку до первой отрисовки (нет вспышки веб-навигации) */
            if (window.triozDesktop || navigator.userAgent.indexOf('Electron') !== -1) d.classList.add('tz-desktop');
            /* ANDROID-LOCK: помечаем Android-оболочку до первой отрисовки — CSS скрывает сайтовые ссылки без вспышки */
            if (navigator.userAgent.indexOf('ConnectAndroid/') !== -1) d.classList.add('tz-android');
            /* MOBILE-FIX: честная высота вьюпорта. В Android WebView юнит dvh может
               не поддерживаться или не пересчитываться при клавиатуре (adjustResize),
               из-за чего каркас мессенджера разваливался. innerHeight обновляется
               всегда — держим её в --tz-app-h и слушаем resize/visualViewport. */
            var setH = function(){ d.style.setProperty('--tz-app-h', window.innerHeight + 'px'); };
            setH();
            window.addEventListener('resize', setH);
            if (window.visualViewport) window.visualViewport.addEventListener('resize', setH);
          })();
        `}} />
      </head>
      <body className={`${inter.variable} ${playfair.variable} font-sans antialiased
        bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 min-h-screen transition-colors duration-300`}>
        <Providers>
          <ConditionalNavbar />
          <MainWrapper>{children}</MainWrapper>
          <BottomNav />
        </Providers>
      </body>
    </html>
  );
}
