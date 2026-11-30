import type { PluginFrontendContext, PluginProblemRenderer, PluginQuestionEditorProps, PluginQuestionRenderer } from "learnharness-plugin-api";
import { CONTRACT_VERSION, QUESTION_TYPE_ID, type MathFormulaAnswer, type MathFormulaPayload } from "./contract.ts";
import { getDerivationEnterCreatesStep, mountAnswered, mountAnswerEditor, setDerivationEnterCreatesStep } from "./editor.ts";

const DERIVATION_KEY_POLICY = "math-formula.derivationEnterCreatesStep";
function readDerivationKeyPolicy(): boolean {
  try { return window.localStorage.getItem(DERIVATION_KEY_POLICY) === "true"; } catch { return false; }
}

/** Frontend activation: register settings and the host question renderer. */
export function activate(ctx: PluginFrontendContext): () => void {
  setDerivationEnterCreatesStep(readDerivationKeyPolicy());
  const unregisterSettings = ctx.registerSettings({ rows: [{
    key: "derivationEnterCreatesStep",
    type: "toggle",
    label: "Enter creates derivation step",
    description: "When enabled for derivation questions, Enter creates a step and Shift+Enter submits. Formula questions are unchanged.",
    value: getDerivationEnterCreatesStep(),
    onChange(value) {
      setDerivationEnterCreatesStep(value);
      try { window.localStorage.setItem(DERIVATION_KEY_POLICY, String(value)); } catch { /* session-local fallback */ }
    },
  }] });
  const unregisterQuestionRenderer = ctx.registerQuestionRenderer({
    id: QUESTION_TYPE_ID,
    supportedContractVersions: [CONTRACT_VERSION],
    mountAnswerEditor,
    mountAnswered(container, props) {
      if (props.signal.aborted) return;
      return mountAnswered(container, props as any);
    },
  } satisfies PluginQuestionRenderer<MathFormulaPayload, MathFormulaAnswer>);
  const unregisterProblem = ctx.registerProblemRenderer({
    id: QUESTION_TYPE_ID,
    supportedContractVersions: [CONTRACT_VERSION],
    async mountSubmissionEditor(container, props) {
      const editor = await mountAnswerEditor(container, {
        ...props,
        answer: props.submission as any,
        onChange: props.onChange as any,
      } as any);
      return {
        update(update: any) { editor.update({ answer: update.submission, active: update.active }); },
        focus: editor.focus,
        handleKeyDown: editor.handleKeyDown,
        appendTranscript: editor.appendTranscript,
        dispose: editor.dispose,
      };
    },
    mountSubmitted(container, props) {
      if (props.signal.aborted) return;
      return mountAnswered(container, { ...props, answer: props.submission as MathFormulaAnswer, grading: props.processing } as any);
    },
  } satisfies PluginProblemRenderer<MathFormulaPayload, MathFormulaAnswer>);
  return () => {
    unregisterProblem();
    unregisterQuestionRenderer();
    unregisterSettings.dispose();
  };
}
