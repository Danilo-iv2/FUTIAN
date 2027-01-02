import type { Metadata } from "next";
import AdCenter from "@/components/AdCenter";

export const metadata: Metadata = {
  title: "FUTIAN Ad Center — Promote to FUTIA Students",
  description:
    "Create, preview, pay for, and track sponsored ad campaigns on FUTIAN.",
};

export default function AdCenterPage() {
  return <AdCenter />;
}
