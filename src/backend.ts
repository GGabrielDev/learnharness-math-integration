import type { PluginBackendContext, PluginQuestionGradingContext } from "learnharness-plugin-api";
import { definition, type MathFormulaAnswer, type MathFormulaPayload } from "./contract.ts";
import { gradeFromContext } from "./grader.ts";

/**
 * Registers the question with host-owned lifecycle. Model selection is deferred
 * until an ambiguous answer is graded; the adapter reads only configured host
 * cheap/strong slots and never invents a provider or fallback model.
 */
export function activate(ctx: PluginBackendContext): () => void {
  const registered = {
    ...definition,
    async gradeAnswer(context: PluginQuestionGradingContext<MathFormulaPayload, MathFormulaAnswer>) {
      return gradeFromContext(context, { inference: ctx.inference });
    },
  };
  return ctx.registerQuestionType(registered as unknown as Parameters<PluginBackendContext["registerQuestionType"]>[0]);
}
