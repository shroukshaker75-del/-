import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";

// Minimal hackathon shell: the full dashboard shell was left out of this export.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <div className="min-h-screen">
      <nav className="flex gap-6 border-b px-6 py-3 text-sm">
        <Link href="/strategy">Strategy</Link>
        <Link href="/content-calendar">Content calendar</Link>
        <Link href="/content">Content</Link>
        <Link href="/media/image">Images</Link>
        <Link href="/media/video">Video</Link>
        <Link href="/agents">Agents</Link>
        <Link href="/automations">Automations</Link>
      </nav>
      <main className="p-6">{children}</main>
    </div>
  );
}
