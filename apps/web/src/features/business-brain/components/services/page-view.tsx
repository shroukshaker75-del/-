"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2, Wrench } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorDescriptionOf } from "@/shared/http/api";
import type { ErrorDescription } from "@/shared/errors/guidance";
import { useServiceForm } from "@/features/business-brain/hooks/use-service-form";
import { MagicAutofillBar } from "@/features/business-brain/components/MagicAutofillBar";

interface Service {
  id: string;
  name: string;
  description?: string | null;
  price?: number | null;
  benefits?: string[];
  targetCustomer?: string | null;
  location?: string | null;
  availability?: string | null;
}

export default function ServicesPage() {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editError, setEditError] = useState<ErrorDescription | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const {
    form,
    set,
    submitting,
    error: formError,
    errorDetail,
    fieldErrors,
    handleSubmit,
    autofill,
    autofilling,
    autofillError,
    autofillNotes,
    filledFields,
    canUndoAutofill,
    undoAutofill,
  } = useServiceForm(async (body) => {
    const { service } = await api<{ service: Service }>(
      "/business-brain/services",
      { method: "POST", body },
    );
    // Show the new card straight away. Reloading the list first made a
    // successful create look identical to a failed one until the round trip.
    setServices((prev) => [service, ...prev]);
    setCreated(service.name);
  });

  // The bar tells the user what the AI needs before it runs, so it needs to
  // know whether they have already supplied an answer in their own words.
  const hasAnswer =
    form.name.trim().length > 0 || form.description.trim().length > 0;

  const load = useCallback(async () => {
    try {
      const data = await api<{ services: Service[] }>("/business-brain/services");
      setServices(data.services);
      setError(null);
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "LOAD_FAILED",
          title: "Could not load your services",
          message: err instanceof Error ? err.message : "Failed to load services",
          guidance: "Check the dev server is running, then refresh the page.",
          severity: "error",
          retryable: true,
        },
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Clear the success banner as soon as the user starts typing again.
  useEffect(() => {
    if (created) setCreated(null);
    // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
  }, [form.name, form.price, form.description, form.benefits]);

  async function handleDelete(id: string) {
    setDeleting(id);
    setError(null);
    try {
      await api(`/business-brain/services/${id}`, { method: "DELETE" });
      setServices((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "DELETE_FAILED",
          title: "Could not delete the service",
          message: err instanceof Error ? err.message : "Failed to delete service",
          guidance: "Nothing was deleted. Try again.",
          severity: "error",
          retryable: true,
        },
      );
    } finally {
      setDeleting(null);
    }
  }

  function startRename(s: Service) {
    setEditing(s.id);
    setEditName(s.name);
    setEditError(null);
  }

  async function commitRename(id: string) {
    const nextName = editName.trim();
    if (nextName.length === 0) {
      setEditError({
        code: "VALIDATION_FAILED",
        title: "Name cannot be empty",
        message: "A service needs a name.",
        guidance: "Type a name and press Enter.",
        severity: "error",
      });
      return;
    }
    if (nextName.length > 200) {
      setEditError({
        code: "VALIDATION_FAILED",
        title: "Name is too long",
        message: `That name is ${nextName.length} characters; the limit is 200.`,
        guidance: "Shorten the name and press Enter.",
        severity: "error",
      });
      return;
    }

    setEditError(null);
    try {
      const { service } = await api<{ service: Service }>(
        `/business-brain/services/${id}`,
        { method: "PATCH", body: { name: nextName } },
      );
      setServices((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...service } : s)),
      );
      setEditing(null);
      setEditName("");
    } catch (err) {
      // Previously this had no catch at all, so a failed rename threw an
      // unhandled rejection and the input silently reverted on reload.
      setEditError(
        errorDescriptionOf(err) ?? {
          code: "RENAME_FAILED",
          title: "Could not rename the service",
          message: err instanceof Error ? err.message : "Failed to rename service",
          guidance: "The name was not changed. Try again.",
          severity: "error",
          retryable: true,
        },
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Services"
        description="Define the services you offer and their pricing."
      />

      <Card data-tour="business-brain-services-add-a-service">
        <CardHeader>
          <CardTitle className="text-base">Add a service</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            <MagicAutofillBar
              onAutofill={() => void autofill()}
              onUndo={canUndoAutofill ? undoAutofill : undefined}
              autofilling={autofilling}
              filledFields={filledFields}
              notes={autofillNotes}
              error={autofillError}
              entityLabel="service"
              hasAnswer={hasAnswer}
              improveHref="/business-brain/profile"
              startHint="Type the service name and one line about it below, then press Fill in for me."
              disabled={submitting}
            />

            {/* A failed create used to be discarded here: the hook's error was
                never rendered, so a rejected submit looked like a dead button. */}
            {errorDetail ? (
              <ErrorNotice
                error={errorDetail}
                onRetry={() => void handleSubmit()}
                retryLabel="Try again"
              />
            ) : formError ? (
              <p
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            ) : created ? (
              <p
                role="status"
                className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground"
              >
                Added &ldquo;{created}&rdquo;.
              </p>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="service-name">Name</Label>
                <Input
                  id="service-name"
                  value={form.name}
                  onChange={set("name")}
                  placeholder="Service name"
                  maxLength={220}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? "service-name-error" : undefined}
                  className={fieldErrors.name ? "border-destructive" : undefined}
                />
                <FieldError id="service-name-error" message={fieldErrors.name} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="service-price">Price</Label>
                <Input
                  id="service-price"
                  value={form.price}
                  onChange={set("price")}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  inputMode="decimal"
                  aria-invalid={Boolean(fieldErrors.price)}
                  aria-describedby={fieldErrors.price ? "service-price-error" : undefined}
                  className={fieldErrors.price ? "border-destructive" : undefined}
                />
                <FieldError id="service-price-error" message={fieldErrors.price} />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="service-description">Description</Label>
              <Textarea
                id="service-description"
                value={form.description}
                onChange={set("description")}
                placeholder="What does this service involve?"
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={
                  fieldErrors.description ? "service-description-error" : undefined
                }
                className={fieldErrors.description ? "border-destructive" : undefined}
              />
              <FieldError id="service-description-error" message={fieldErrors.description} />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="service-benefits">Benefits (comma-separated)</Label>
              <Textarea
                id="service-benefits"
                value={form.benefits}
                onChange={set("benefits")}
                placeholder="benefit one, benefit two"
                aria-invalid={Boolean(fieldErrors.benefits)}
                aria-describedby={
                  fieldErrors.benefits ? "service-benefits-error" : undefined
                }
                className={fieldErrors.benefits ? "border-destructive" : undefined}
              />
              <FieldError id="service-benefits-error" message={fieldErrors.benefits} />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="service-targetCustomer">Target customer</Label>
                <Input
                  id="service-targetCustomer"
                  value={form.targetCustomer}
                  onChange={set("targetCustomer")}
                  placeholder="Who is this for?"
                  aria-invalid={Boolean(fieldErrors.targetCustomer)}
                  aria-describedby={
                    fieldErrors.targetCustomer ? "service-targetCustomer-error" : undefined
                  }
                  className={fieldErrors.targetCustomer ? "border-destructive" : undefined}
                />
                <FieldError
                  id="service-targetCustomer-error"
                  message={fieldErrors.targetCustomer}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="service-location">Location</Label>
                <Input
                  id="service-location"
                  value={form.location}
                  onChange={set("location")}
                  placeholder="e.g. Remote, on-site"
                  aria-invalid={Boolean(fieldErrors.location)}
                  aria-describedby={
                    fieldErrors.location ? "service-location-error" : undefined
                  }
                  className={fieldErrors.location ? "border-destructive" : undefined}
                />
                <FieldError id="service-location-error" message={fieldErrors.location} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="service-availability">Availability</Label>
                <Input
                  id="service-availability"
                  value={form.availability}
                  onChange={set("availability")}
                  placeholder="e.g. Weekdays 9-5"
                  aria-invalid={Boolean(fieldErrors.availability)}
                  aria-describedby={
                    fieldErrors.availability ? "service-availability-error" : undefined
                  }
                  className={fieldErrors.availability ? "border-destructive" : undefined}
                />
                <FieldError
                  id="service-availability-error"
                  message={fieldErrors.availability}
                />
              </div>
            </div>

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Creating…" : "Create service"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && <ErrorNotice error={error} onRetry={() => void load()} retryLabel="Reload services" />}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading services…</p>
      ) : services.length === 0 ? (
        <EmptyState
          icon={<Wrench className="h-6 w-6" />}
          title="No services yet"
          description="Add your first service above to start building your business brain."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((service) => (
            <Card key={service.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  {editing === service.id ? (
                    <input
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={() => void commitRename(service.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename(service.id);
                        if (e.key === "Escape") {
                          setEditing(null);
                          setEditError(null);
                        }
                      }}
                      aria-label="Service name"
                      className="h-8 flex-1 rounded-lg border border-border bg-transparent px-2 text-sm"
                    />
                  ) : (
                    <CardTitle className="text-base">{service.name}</CardTitle>
                  )}
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startRename(service)} title="Rename">
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 hover:bg-destructive/20"
                      onClick={() => void handleDelete(service.id)}
                      disabled={deleting === service.id}
                      title="Delete"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {editing === service.id && (
                  <FieldError message={editError?.message} />
                )}
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {service.description && (
                  <p className="text-sm text-muted-foreground">{service.description}</p>
                )}
                <div className="text-sm">
                  <span className="text-xs text-muted-foreground">Price: </span>
                  {service.price !== null && service.price !== undefined
                    ? `$${Number(service.price).toFixed(2)}`
                    : "—"}
                </div>
                {service.benefits && service.benefits.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {service.benefits.map((b) => (
                      <span key={b} className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        {b}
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
