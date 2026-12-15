'use client';

import { useEffect, useState } from 'react';
import { Check, Coffee, Copy, Download, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { CategoryPicker } from '@/components/category-picker';
import { ProviderGrid } from '@/components/provider-grid';
import { CATEGORIES, type Category } from '@/lib/ai/taxonomy';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, PROVIDERS } from '@/lib/providers';
import { REGION_CODES, detectRegion, regions } from '@/lib/regions';

// Same defaults as DEFAULT_CATEGORIES in lib/config.ts - repeated because that
// module is server-only (it uses Buffer) and must not be imported by the client.
const DEFAULT_CATEGORY_SELECTION: Category[] = ['Action', 'Comedy', 'Drama'];

export default function Home() {
  const [country, setCountry] = useState('Any');
  const [providers, setProviders] = useState<string[]>(DEFAULT_PROVIDERS);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORY_SELECTION);
  const [rpdbKey, setRpdbKey] = useState('');
  const [installUrl, setInstallUrl] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // Region detection runs after hydration: the server cannot know the viewer's timezone.
  useEffect(() => setCountry(detectRegion()), []);

  const toggleProvider = (id: string) =>
    setProviders(current => (current.includes(id) ? current.filter(provider => provider !== id) : [...current, id]));

  const toggleCategory = (category: Category) =>
    setCategories(current =>
      current.includes(category) ? current.filter(selected => selected !== category) : [...current, category]
    );

  const install = () => {
    if (!providers.length || !categories.length) {
      setError('Choose at least one provider and one category.');
      return;
    }
    setError('');
    // Mirrors encodeConfig in lib/config.ts, which is server-only.
    const countryCode = REGION_CODES[country] ?? DEFAULT_COUNTRY;
    const parts = [providers.join(','), countryCode, categories.join(','), rpdbKey, Date.now()];
    let encoded: string;
    try {
      encoded = btoa(parts.join(':'));
    } catch {
      setError('The RPDB key can only contain plain ASCII characters.');
      return;
    }
    const base = process.env.NEXT_PUBLIC_APP_URL || window.location.origin;
    const url = `${base}/${encodeURIComponent(encoded)}/manifest.json`;
    setInstallUrl(url);
    setCopied(false);
    window.location.href = url.replace(/^https?:\/\//, 'stremio://');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
    } catch {
      // Clipboard access can be denied - the URL stays selectable in the input.
    }
  };

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-10 px-4 py-12 md:flex-row md:gap-20">
      <section className="flex w-full max-w-md flex-col gap-6">
        <div className="flex items-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
            <Sparkles className="size-6 text-primary" />
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">catalogAi</h1>
        </div>
        <p className="text-muted-foreground">
          AI-organized streaming catalogs for Stremio. Pick your streaming services, genres and country - your
          personal addon is one click away.
        </p>
        <Button asChild variant="outline" className="w-fit">
          <a href="https://ko-fi.com/rab1t" target="_blank" rel="noopener noreferrer">
            <Coffee className="size-4" />
            Support on Ko-fi
          </a>
        </Button>
      </section>

      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Configure addon</CardTitle>
          <CardDescription>All settings are encoded in the install URL - nothing is stored on the server.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label htmlFor="country">Country</Label>
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger id="country" className="w-full">
                <SelectValue placeholder="Select a country" />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(regions).map(name => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Providers</span>
            <ProviderGrid providers={PROVIDERS} selected={providers} onToggle={toggleProvider} />
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Categories</span>
            <CategoryPicker categories={CATEGORIES} selected={categories} onToggle={toggleCategory} />
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <Label htmlFor="rpdb-key">RPDB key</Label>
            <Input
              id="rpdb-key"
              value={rpdbKey}
              onChange={event => setRpdbKey(event.target.value)}
              placeholder="RPDB key (optional)"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Button type="button" size="lg" className="w-full" onClick={install}>
              <Download className="size-4" />
              Install addon
            </Button>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          {installUrl && (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
              <Label htmlFor="install-url" className="text-xs text-muted-foreground">
                Manual install URL
              </Label>
              <div className="flex gap-2">
                <Input id="install-url" readOnly value={installUrl} className="text-xs" />
                <Button type="button" variant="outline" onClick={copy}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                If Stremio does not open automatically, paste this URL into Stremio&apos;s addon search.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
