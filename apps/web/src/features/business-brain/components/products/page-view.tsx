"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Package, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/shared/http/api";
import { ProductForm } from "./product-form";

interface Product {
  id: string;
  name: string;
  description?: string | null;
  price?: number | null;
  cost?: number | null;
  margin?: number | null;
  features?: string[];
  benefits?: string[];
  targetCustomer?: string | null;
}

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `$${Number(value).toFixed(2)}`;
}

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [onboardingNames, setOnboardingNames] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ products: Product[]; onboardingNames?: string[] }>(
        "/business-brain/products",
      );
      setProducts(data.products);
      setOnboardingNames(data.onboardingNames ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Turn the products typed during onboarding into catalog rows in one click.
   * Onboarding now does this automatically, so anything still listed here is
   * either from a workspace created before that, or a service the user meant to
   * file under Services rather than Products.
   */
  async function handleImport() {
    if (onboardingNames.length === 0 || importing) return;
    setImporting(true);
    setError(null);
    try {
      const res = await api<{ created: number }>("/business-brain/products/import", {
        method: "POST",
        body: { names: onboardingNames },
      });
      setImported(
        res.created === 1 ? "1 product imported" : `${res.created} products imported`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import products");
    } finally {
      setImporting(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api(`/business-brain/products/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete product");
    }
  }

  async function startRename(product: Product) {
    setEditing(product.id);
    setEditName(product.name);
  }

  async function commitRename(id: string) {
    await api(`/business-brain/products/${id}`, {
      method: "PATCH",
      body: { name: editName },
    });
    setEditing(null);
    setEditName("");
    await load();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Products"
        description="Manage your product catalog, pricing, and key features."
      />

      <Card data-tour="business-brain-products-add-a-product">
        <CardHeader>
          <CardTitle className="text-base">Add a product</CardTitle>
        </CardHeader>
        <CardContent>
          <ProductForm onCreated={load} />
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {!loading && onboardingNames.length > 0 && (
        <Card className="border-dashed" data-tour="business-brain-products-from-your-onboarding">
          <CardHeader>
            <CardTitle className="text-base">From your onboarding</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              You listed these when you set up your business brain, but they have no
              product details yet. Import them to add a price, cost and margin.
            </p>
            <ul className="flex flex-wrap gap-2">
              {onboardingNames.map((name) => (
                <li
                  key={name}
                  className="rounded-md border border-border bg-muted px-2 py-1 text-xs"
                >
                  {name}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-3">
              <Button onClick={() => void handleImport()} disabled={importing}>
                {importing ? "Importing…" : "Import as products"}
              </Button>
              <span className="text-xs text-muted-foreground">
                Added to services instead? Add them on the Services page.
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {!loading && imported && onboardingNames.length === 0 && (
        <p className="text-sm text-muted-foreground">{imported}</p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading products…</p>
      ) : products.length === 0 ? (
        <EmptyState
          icon={<Package className="h-6 w-6" />}
          title="No products yet"
          description="Add your first product above to start building your business brain."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => (
            <Card key={product.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  {editing === product.id ? (
                    <input
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={() => void commitRename(product.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename(product.id);
                        if (e.key === "Escape") setEditing(null);
                      }}
                      className="h-8 flex-1 rounded-lg border border-border bg-transparent px-2 text-sm"
                    />
                  ) : (
                    <CardTitle className="text-base">{product.name}</CardTitle>
                  )}
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => startRename(product)}
                      title="Rename"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 hover:bg-destructive/20"
                      onClick={() => void handleDelete(product.id)}
                      title="Delete"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {product.description && (
                  <p className="text-sm text-muted-foreground">{product.description}</p>
                )}
                <div className="flex gap-4 text-sm">
                  <div className="flex flex-col">
                    <span className="text-xs text-muted-foreground">Price</span>
                    <span>{formatMoney(product.price)}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-xs text-muted-foreground">Cost</span>
                    <span>{formatMoney(product.cost)}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-xs text-muted-foreground">Margin</span>
                    <span>
                      {product.margin !== null && product.margin !== undefined
                        ? `${product.margin}%`
                        : "—"}
                    </span>
                  </div>
                </div>
                {product.features && product.features.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {product.features.map((f) => (
                      <span
                        key={f}
                        className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
