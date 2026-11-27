import type { LLMGateway } from "@ai-marketing-os/ai";
import type { InterviewLLMFunctions } from "@ai-marketing-os/domain";
import type { ZodType } from "zod";

/**
 * Adapts an `LLMGateway` (provider-agnostic text/structured calls) to the
 * `InterviewLLMFunctions` shape the domain interview engine expects.
 *
 * The domain package stays Zod-only; every LLM integration for the interview
 * goes through this seam so routes/worker never touch provider SDKs directly.
 */
export function gatewayToInterviewLLM(
  gateway: LLMGateway,
): InterviewLLMFunctions {
  return {
    generateText: async (prompt, options) => {
      const response = await gateway.generateText(prompt, {
        system: options?.system,
        temperature: options?.temperature,
        maxTokens: options?.maxTokens,
      });
      return response.text;
    },
    generateStructuredOutput: async <T>(prompt: string, schema: ZodType<T>, options?: { maxTokens?: number }) =>
      gateway.generateStructuredOutput<T>(prompt, schema, options),
  };
}