import type { PluginBackendContext, PluginQuestionGradingContext } from "learnharness-plugin-api";
import { definition, problemDefinition, practiceInstructions, teachInstructions, type MathFormulaAnswer, type MathFormulaPayload } from "./contract.ts";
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
  const unregisterQuestion = ctx.registerQuestionType(registered as unknown as Parameters<PluginBackendContext["registerQuestionType"]>[0]);
  const unregisterProblem = ctx.registerProblemType({
    ...problemDefinition,
    async processSubmission(context: any) {
      return gradeFromContext({ ...context, answer: context.submission }, { inference: ctx.inference });
    },
  } as unknown as Parameters<PluginBackendContext["registerProblemType"]>[0]);
  const unregisterTeachInstructions = ctx.registerInstructions({ agents: ["teacher", "prober"], text: teachInstructions });
  const unregisterPracticeInstructions = ctx.registerInstructions({ agents: ["practice"], text: practiceInstructions });
  return () => {
    unregisterPracticeInstructions();
    unregisterTeachInstructions();
    unregisterProblem();
    unregisterQuestion();
  };
}
