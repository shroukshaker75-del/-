import type { NextRequest } from "next/server";
import { dispatchVideo } from "@/features/publishing/server/dispatch";
export function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { return dispatchVideo(request, context, true); }
