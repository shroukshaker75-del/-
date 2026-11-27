"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  BusinessGoalsSchema,
  primaryGoalOptions,
  type PrimaryGoal,
} from "@ai-marketing-os/domain/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { api } from "@/shared/http/api";

const GOAL_LABELS: Record<PrimaryGoal, string> = {
  MORE_SALES: "More Sales",
  MORE_LEADS: "More Leads",
  BRAND_AWARENESS: "Brand Awareness",
  WEBSITE_TRAFFIC: "Website Traffic",
  FOLLOWERS: "Followers",
  APP_DOWNLOADS: "App Downloads",
  STORE_VISITS: "Store Visits",
  BOOKINGS: "Bookings",
  WHATSAPP_CONVERSATIONS: "WhatsApp Conversations",
  EMAIL_SUBSCRIBERS: "Email Subscribers",
  REPEAT_CUSTOMERS: "Repeat Customers",
};

export default function OnboardingGoalsPage() {
  const router = useRouter();
  const [selectedGoals, setSelectedGoals] = useState<PrimaryGoal[]>([]);
  const [primaryGoal, setPrimaryGoal] = useState<PrimaryGoal>("MORE_SALES");
  const [primaryGoalDescription, setPrimaryGoalDescription] = useState("");
  const [secondaryGoal, setSecondaryGoal] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const ONBOARDING_SKIP_KEY = "onboarding-skipped";

  // Skipping stores a local reminder (overview banner + alerts feed) so the
  // user can complete onboarding later.
  const skip = () => {
    try {
      localStorage.setItem(ONBOARDING_SKIP_KEY, String(Date.now()));
    } catch { /* Optional persisted preference: continue with the in-memory value. */ }
    router.push("/content");
  };

  const toggleGoal = (goal: PrimaryGoal) => {
    setSelectedGoals((prev) =>
      prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = BusinessGoalsSchema.safeParse({
      goals: selectedGoals,
      primaryGoal,
      primaryGoalDescription,
      secondaryGoal: secondaryGoal || undefined,
    });

    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join(".");
        fieldErrors[path] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }

    setErrors({});

    const step1Raw = sessionStorage.getItem("onboarding-step1");
    if (!step1Raw) {
      router.push("/onboarding");
      return;
    }

    const step1 = JSON.parse(step1Raw);

    // Submit the full onboarding payload to the API route.
    //
    // `api()` (not a bare fetch) so the active workspace's id rides along in
    // `x-organization-id`. Without it the route had no idea which workspace was
    // being set up and fell back to matching on the typed business name.
    api<{ organization: { id: string; slug: string; name: string } }>("/onboarding", {
      method: "POST",
      body: {
        businessInfo: step1,
        businessGoals: parsed.data,
      },
    })
      .then(() => {
        sessionStorage.removeItem("onboarding-step1");
        try {
          localStorage.removeItem(ONBOARDING_SKIP_KEY);
        } catch { /* Optional persisted preference: continue with the in-memory value. */ }
        router.push("/content");
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "Something went wrong";
        setErrors({ submit: message });
      });
  };

  return (
    <div className="flex w-full max-w-2xl flex-col">
      <Card>
      <CardHeader>
        <CardTitle>What are your goals?</CardTitle>
        <CardDescription>
          Step 2 of 2 · Select the outcomes you want to drive, then pick a primary focus.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label>Select all that apply</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {primaryGoalOptions.map((goal) => (
                <Checkbox
                  key={goal}
                  label={GOAL_LABELS[goal]}
                  checked={selectedGoals.includes(goal)}
                  onCheckedChange={() => toggleGoal(goal)}
                />
              ))}
            </div>
            {errors.goals && <p className="text-xs text-red-400">{errors.goals}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="primaryGoal">Primary Goal</Label>
            <Select
              id="primaryGoal"
              value={primaryGoal}
              onChange={(e) => setPrimaryGoal(e.target.value as PrimaryGoal)}
            >
              {primaryGoalOptions.map((goal) => (
                <option key={goal} value={goal} className="bg-popover">
                  {GOAL_LABELS[goal]}
                </option>
              ))}
            </Select>
            {errors.primaryGoal && <p className="text-xs text-red-400">{errors.primaryGoal}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="primaryGoalDescription">
              Primary Goal Description
            </Label>
            <Input
              id="primaryGoalDescription"
              value={primaryGoalDescription}
              onChange={(e) => setPrimaryGoalDescription(e.target.value)}
              placeholder="e.g., 100 qualified leads/month"
            />
            {errors.primaryGoalDescription && (
              <p className="text-xs text-red-400">{errors.primaryGoalDescription}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="secondaryGoal">Secondary Goal (optional)</Label>
            <Input
              id="secondaryGoal"
              value={secondaryGoal}
              onChange={(e) => setSecondaryGoal(e.target.value)}
              placeholder="e.g., Grow Instagram to 10k followers"
            />
            {errors.secondaryGoal && (
              <p className="text-xs text-red-400">{errors.secondaryGoal}</p>
            )}
          </div>

          {errors.submit && <p className="text-sm text-red-400">{errors.submit}</p>}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => router.push("/onboarding")}>
                Back
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={skip}
                className="text-muted-foreground hover:text-foreground"
                title="You can complete onboarding later from the overview page"
              >
                Skip for now
              </Button>
            </div>
            <Button type="submit">Complete onboarding</Button>
          </div>
        </form>
      </CardContent>
    </Card>
    </div>
  );
}
