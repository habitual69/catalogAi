import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'catalogAi',
  description: 'AI-organized streaming catalogs for Stremio',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="dark bg-background text-foreground">{children}</body>
    </html>
  );
}
