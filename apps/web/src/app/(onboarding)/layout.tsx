export default function OnboardingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-screen justify-center bg-background px-4 py-8">
      {/* Length varies per step (form vs. chat page) so width is set per-route. */}
      {children}
    </div>
  );
}
