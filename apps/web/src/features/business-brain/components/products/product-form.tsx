"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/shared/http/api";
import { useProductForm } from "@/features/business-brain/hooks/use-product-form";
import { ErrorNotice } from "@/components/ErrorNotice";
import { describeError } from "@/shared/errors/guidance";

interface ProductFormProps {
  onCreated: () => void;
}

export function ProductForm({ onCreated }: ProductFormProps) {
  const { form, set, submitting, error, errorDetail, handleSubmit, reset } = useProductForm(
    async (body) => {
      await api("/business-brain/products", { method: "POST", body });
      onCreated();
      // Success path only: a throw above skips both lines, so a failed save
      // keeps the user's input. (The shared hook also resets on success; this
      // makes the inline create form's clearing explicit at the call site.)
      reset();
    },
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && (
        <ErrorNotice
          error={
            errorDetail ?? describeError("ACTION_FAILED", error, { retryable: true })
          }
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" value={form.name} onChange={set("name")} required placeholder="Product name" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="targetCustomer">Target customer</Label>
          <Input id="targetCustomer" value={form.targetCustomer} onChange={set("targetCustomer")} placeholder="e.g. Small business owners" />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="description">Description</Label>
        <Textarea id="description" value={form.description} onChange={set("description")} placeholder="What does this product do?" />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="price">Price</Label>
          <Input id="price" value={form.price} onChange={set("price")} type="number" step="0.01" min="0" placeholder="0.00" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cost">Cost</Label>
          <Input id="cost" value={form.cost} onChange={set("cost")} type="number" step="0.01" min="0" placeholder="0.00" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="margin">Margin %</Label>
          <Input id="margin" value={form.margin} onChange={set("margin")} type="number" placeholder="0" />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="features">Features (comma-separated)</Label>
        <Textarea id="features" value={form.features} onChange={set("features")} placeholder="feature one, feature two" />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="benefits">Benefits (comma-separated)</Label>
        <Textarea id="benefits" value={form.benefits} onChange={set("benefits")} placeholder="benefit one, benefit two" />
      </div>

      <Button type="submit" disabled={submitting} className="self-start">
        {submitting ? "Creating…" : "Create product"}
      </Button>
    </form>
  );
}
