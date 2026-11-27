import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "TZ.Connect — мессенджер",
  description: "Мессенджер для общения, сообществ и совместной работы.",
};

export default function ConnectLayout({ children }: { children: React.ReactNode }) {
  return children;
}
