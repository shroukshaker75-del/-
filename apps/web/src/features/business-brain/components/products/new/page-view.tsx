"use client";

import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useProductForm } from "@/features/business-brain/hooks/use-product-form";
import { ErrorNotice } from "@/components/ErrorNotice";
import { MagicAutofillBar } from "@/features/business-brain/components/MagicAutofillBar";
import { api } from "@/shared/http/api";
import { describeError } from "@/shared/errors/guidance";

export default function NewProductPage() {
  const router = useRouter();
  const {
    form,
    set,
    submitting,
    error,
    errorDetail,
    handleSubmit: submit,
    autofill,
    autofilling,
    autofillError,
    autofillNotes,
    filledFields,
    canUndoAutofill,
    undoAutofill,
  } = useProductForm(async (body) => {
    await api("/business-brain/products", { method: "POST", body });
    router.push("/business-brain/products");
  });

  // The bar tells the user what the AI needs before it runs, so it needs to
  // know whether they have already supplied an answer in their own words.
  const hasAnswer =
    form.name.trim().length > 0 || form.description.trim().length > 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="New Product"
        description="Add a product to your business brain."
        actions={
          <Button variant="outline" onClick={() => router.push("/business-brain/products")}>
            Cancel
          </Button>
        }
      />

      <Card data-tour="business-brain-products-new-product-details">
        <CardHeader>
          <CardTitle className="text-base">Product details</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <MagicAutofillBar
              onAutofill={() => void autofill()}
              onUndo={canUndoAutofill ? undoAutofill : undefined}
              autofilling={autofilling}
              filledFields={filledFields}
              notes={autofillNotes}
              error={autofillError}
              entityLabel="product"
              hasAnswer={hasAnswer}
              improveHref="/business-brain/profile"
              startHint="Type the product name and one line about it below, then press Fill in for me."
              disabled={submitting}
            />

            {error && (
              <ErrorNotice
                error={
                  errorDetail ??
                  describeError("ACTION_FAILED", error, { retryable: true })
                }
              />
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">Name</label>
                <input
                  value={form.name}
                  onChange={set("name")}
                  required
                  placeholder="Product name"
                  className="flex h-9 w-full rounded-lg border border-border bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">Target customer</label>
                <input
                  value={form.targetCustomer}
                  onChange={set("targetCustomer")}
                  placeholder="e.g. Small business owners"
                  className="flex h-9 w-full rounded-lg border border-border bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">Description</label>
              <textarea
                value={form.description}
                onChange={set("description")}
                placeholder="What does this product do?"
                className="flex min-h-[60px] w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">Price</label>
                <input
                  type="number"
                  value={form.price}
                  onChange={set("price")}
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  className="flex h-9 w-full rounded-lg border border-border bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">Cost</label>
                <input
                  type="number"
                  value={form.cost}
                  onChange={set("cost")}
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  className="flex h-9 w-full rounded-lg border border-border bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">Margin %</label>
                <input
                  type="number"
                  value={form.margin}
                  onChange={set("margin")}
                  placeholder="0"
                  className="flex h-9 w-full rounded-lg border border-border bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">Features (comma-separated)</label>
              <textarea
                value={form.features}
                onChange={set("features")}
                placeholder="feature one, feature two"
                className="flex min-h-[60px] w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">Benefits (comma-separated)</label>
              <textarea
                value={form.benefits}
                onChange={set("benefits")}
                placeholder="benefit one, benefit two"
                className="flex min-h-[60px] w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Creating…" : "Create product"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
