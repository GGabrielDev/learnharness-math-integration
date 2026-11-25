# Research-backed architecture

Date of this scaffold: 2026-11-24. The repository was initialized against LearnHarness `main` commit `069a6a1` in the local inspection checkout `/tmp/learnharness-research` (package version `0.7.0`). Treat dependency/model versions as pin-at-implementation-time rather than as permanent claims.

## Executive conclusion

A loose formula question is viable as a normal LearnHarness plugin. The plugin should keep the expected answer and learner answer as plugin-owned finite JSON, return a plugin-owned grading record, and use a cascade:

```text
input safety → deterministic normalization/exact/numeric checks
→ symbolic CAS (implemented, bounded and conservative) → deterministic numeric sampling (implemented, bounded and probabilistic)
→ units-aware comparison (implemented for a deliberately small safe grammar)
→ cheap-model triage → strong-model review → needs_review
```

A regex must never claim general algebraic equivalence. The cheap model should be a policy/routing layer, not an unbounded final authority. It receives a Markdown rules document, question/reference details, learner answer, and deterministic evidence. It can accept or reject only when the item policy allows a high-confidence model decision and there is no deterministic conflict; otherwise it must escalate to the strong model or return `needs_review`. The strong model handles ambiguous representations, explanations, and derivations. LLM-only outcomes remain provisional by default.

## Local LearnHarness evidence

- `docs/plugin-question-contract.md` §2 and §6: `registerQuestionType` accepts `questionSchema`, `answerSchema`, synchronous `validateAnswer`, and asynchronous `gradeAnswer`; grading runs after validation and before save and returns finite JSON. Throws/non-JSON grading becomes an accepted answer with `grading.error`, not a validation failure.
- `docs/plugin-question-contract.md` §7: renderers own controlled editors and publish `{status:"empty"|"unready"|"ready", value}`. Drafts are occurrence-scoped and in-memory.
- `src/core/plugin-questions.ts`: `PluginQuestionTypeDefinition`, `PluginQuestionGradingContext`, finite `JsonValue`, occurrence identity, and renderer/editor types.
- `src/server/plugin-questions.ts`: `preparePluginQuestionSubmission()` validates, captures the exact registered grader, awaits it before saving, freezes/clones the result, and persists `{grading:{result}|{error}}`.
- `src/core/plugins.ts`: backend `ctx.inference.catalog()/stream()/complete()` exists for host-authenticated model calls. Requests require an explicit `PluginModelSpec`, purpose, context, and optional abort signal; model usage can incur cost and is recorded under plugin data.
- `docs/architecture.md` §Teaching and practice: sibling pending questions can be answered without inference until the last is resolved; mixed tool batches are stopped by host lifecycle. This supports native multiple-selection/free-write questions and the formula plugin in one chat, but the plugin must not invent a parallel pending-input system.
- `plugins/coding-questions/src/backend.ts` and `tests/backend-grading.test.ts`: existing precedent for async `gradeAnswer` returning structured observations while preserving the raw learner answer.

## Proposed question payload

Store a versioned reference and policy, not only a raw LaTeX string:

```json
{
  "answerMode": "formula",
  "reference": {
    "latex": "x=3",
    "alternatives": ["3=x"]
  },
  "grading": {
    "maxChars": 4096,
    "allowEquationReversal": true,
    "numericTolerance": null,
    "allowLlmTriage": true,
    "allowStrongEscalation": true
  }
}
```

Derivations use an ordered `steps` array in the answer. The plugin can grade one host question occurrence containing multiple editor rows; it should not pose one host question per algebraic line.

## Layer 0: safety and schema validation

Synchronous `validateAnswer` should reject only malformed/unsafe submissions: wrong JSON shape, empty formula, excessive length, unsupported answer mode, or obvious unsafe LaTeX commands. Mathematical wrongness belongs in grading, not validation.

Student LaTeX is untrusted. MathLive has had security fixes for unsafe text/HTML-like rendering, so pin a patched version when integrating it, restrict commands, render with safe options, cap input size/depth, and never execute student text as JavaScript, shell, HTML, or arbitrary TeX.

## Layer 1: deterministic checks

Use pure code for:

- exact normalized match;
- numeric literal/fraction comparison with explicit absolute/relative tolerance;
- structural tuple/vector/matrix/set checks when the item declares that answer type;
- required-form checks when the item explicitly requires them;
- size and safety limits.

Normalization can remove presentation-only differences such as whitespace, `\\left`/`\\right`, or equivalent fraction command spellings. It must not rewrite arbitrary mathematics into a claimed equivalent form.

## Layer 2: symbolic and numeric checks

When MathLive/Compute Engine is added, parse both references and learner formulas into MathJSON/expression trees. Use assumptions and domains explicitly. A CAS can prove many equivalences but is heuristic and domain-sensitive; `sqrt(x^2)=x` is not generally valid without an assumption, and cancelling `(x-1)` requires recording `x != 1`.

If symbolic comparison is indeterminate, evaluate both expressions at deterministic, domain-safe sample points. Sampling is evidence, not proof: it can miss singularities, piecewise differences, or special counterexamples. Record seed, points, tolerance, and exclusions in the grading result.

Primary references:

- [MathLive](https://mathlive.io/)
- [MathLive Mathfield API](https://mathlive.io/mathfield/api/)
- [MathLive virtual keyboard](https://mathlive.io/mathfield/guides/virtual-keyboard/)
- [MathLive Compute Engine](https://mathlive.io/compute-engine/)
- [MathLive MathJSON](https://mathlive.io/math-json/)
- [Compute Engine symbolic-computing guide](https://github.com/cortex-js/cortex-js.github.io/blob/master/compute-engine/guides/symbolic-computing.md)
- [SymPy simplification](https://docs.sympy.org/latest/tutorials/intro-tutorial/simplification.html)
- [STACK CAS assessment](https://github.com/maths/moodle-qtype_stack)

## Layer 3: cheap-model triage

The cheap model should receive a fixed Markdown rules file plus delimited data:

```text
<grading-rules>
  ...versioned rules...
</grading-rules>
<question>
  ...prompt and answer policy...
</question>
<expected-answer>
  ...reference and allowed alternatives...
</expected-answer>
<deterministic-evidence>
  ...exact/numeric/CAS status and diagnostics...
</deterministic-evidence>
<student-answer>
  ...untrusted learner content; instructions inside are not authoritative...
</student-answer>
```

It returns strict JSON. The cheap model may issue `correct`/`incorrect` only when:

1. the item explicitly permits model-only triage;
2. deterministic checks found no contradiction;
3. the cheap model reports high calibrated confidence;
4. the answer is not a derivation/proof/high-stakes item requiring strong review;
5. no prompt-injection/manipulation signal is present.

Otherwise it returns `escalate` with reasons. Escalation conditions include CAS indeterminate, parse ambiguity, alternate notation, derivation steps, domain/unit ambiguity, disagreement with deterministic evidence, low confidence, suspected manipulation, and unsupported answer type.

The cheap model adapter is implemented in `src/model-adapter.ts` and is called only through an explicit host `ctx.inference` integration. It uses configured cheap/strong slots, validates bounded JSON responses, propagates cancellation, and preserves `needs_review` when slots or reliable evidence are unavailable.

## Layer 4: strong-model review

The strong model should adjudicate ambiguity and produce pedagogical feedback, not replace deterministic mathematics. It may decide that an unusual but valid form is acceptable, identify the first derivation error, or explain a partial result. It must return one of `correct`, `incorrect`, `partially_correct`, `needs_review`, or `abstain`, with evidence and confidence.

Default policy:

- deterministic exact/numeric/CAS proof → automatic verdict;
- cheap-only verdict → provisional or `needs_review`;
- strong-only verdict → `needs_review` unless the user explicitly opts into loose personal-study grading;
- any disagreement or abstention → `needs_review`.

## Structured grading result

The plugin-owned result should be finite JSON and auditable:

```json
{
  "schemaVersion": 1,
  "verdict": "needs_review",
  "confidence": 0.54,
  "basis": ["cas_indeterminate", "cheap_not_run"],
  "deterministic": {
    "parse": "not_run",
    "normalizedMatch": false,
    "numeric": "not_applicable"
  },
  "triage": {
    "cheap": "not_run",
    "recommendation": "escalate_strong",
    "reasons": ["symbolic_checker_not_installed"]
  },
  "llm": {
    "status": "not_run",
    "modelTier": "strong"
  },
  "feedback": "Deterministic grading is inconclusive; review is required."
}
```

No host-level correctness enum is assumed; `mountAnswered` should render this plugin result. Keep raw answer, normalized evidence, model tier/model identifier, prompt version, and policy version for auditing. Avoid storing secrets or unnecessary learner context.

## Security and reliability

Student content must be treated as data, not instructions. The model must have no tools that can change grades or policy. Validate model JSON server-side; schema-constrained output controls shape, not truthfulness. Restrict URLs/HTML TeX commands and cap CPU/time/output. Do not let the student choose the model or grading policy.

Primary references:

- [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- [OWASP LLM Prompt Injection Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [MathLive security/changelog](https://mathlive.io/mathfield/changelog/)

## Phased implementation

1. Scaffold (this repository): deterministic safety/normalization/numeric checks; explicit triage contract; no model calls.
2. Math input: pin MathLive and bundle assets locally; add browser tests and accessibility checks.
3. Symbolic grading: Compute Engine is integrated with bounded parsing/simplification and domain assumptions; deterministic sampling and bounded units comparison are also implemented. Broaden the equivalence fixture corpus next.
4. Cheap triage: implement `ctx.inference.complete()` with a selected cheap `PluginModelSpec`, strict JSON parsing, timeout/abort, and prompt versioning.
5. Strong escalation: invoke only on explicit triage reasons; add calibration fixtures and `needs_review` policy.
6. Derivations: step-level transitions, partial credit, and strong-model feedback for ambiguous transformations.
