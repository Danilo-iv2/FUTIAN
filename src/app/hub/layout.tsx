import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "FUTIAN Hub — Contributor Portal",
  robots: {
    index: false,
    follow: false,
  },
};

export default function ContributorHubLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
