export default function InterviewLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Wider than the wizard steps: chat + live completeness panel side by side.
  return <div className="flex w-full max-w-5xl flex-col gap-6">{children}</div>;
}