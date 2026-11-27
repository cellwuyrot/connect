import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "О проекте — TZ.Connect",
  description: "Мессенджер TZ.Connect: информация и загрузка приложения.",
};

export default function AboutLayout({ children }: { children: React.ReactNode }) {
  return children;
}
