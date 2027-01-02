import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "FUTIAN Console",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function SecretConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
