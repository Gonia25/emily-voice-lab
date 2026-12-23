// Public, text-only boundary shared by the GPU, CPU and recovery adapters.
// A malformed answer is a turn failure. Re-downloading the model cannot fix it.
export class ModelAnswerError extends Error {
  constructor(message) {
    super(message)
    this.name = "ModelAnswerError"
  }
}

export function codeChoices(list) {
  if (list == null) return null
  if (!Array.isArray(list) || !list.length || list.length > 128 ||
      !list.every(s => typeof s === "string" && /^(?:G?\d{1,5}|I|A|U)$/.test(s))) {
    throw new ModelAnswerError("Invalid local classification menu")
  }
  return [...new Set(list)]
}

export function visibleAnswer(text, finishReason, choices) {
  // Qwen3's disabled-thinking response may start with one empty block.
  // Never strip a nonempty block, copy reasoning to a transcript or play it.
  if (typeof text !== "string") throw new ModelAnswerError("Missing local model output")
  const value = text.replace(/^\s*<think>\s*<\/think>\s*/,"").trim()
  if (!value || /<\s*\/?\s*think\b|<\|(?:im|endof)/i.test(value))
    throw new ModelAnswerError("Malformed local model output")
  if (finishReason && finishReason !== "stop")
    throw new ModelAnswerError("Incomplete local model output")
  if (choices && !choices.includes(value))
    throw new ModelAnswerError("Invalid local decision")
  return value
}

// Keep app callbacks and AbortSignals out of worker structured-clone messages.
export function decodingRequest(request = {}) {
  const {messages,choiceCodes} = request
  const allowed = codeChoices(choiceCodes)
  const temp = Number.isFinite(request.temperature) ? request.temperature : 0
  const temperature = allowed ? 0 : Math.max(0, Math.min(1, temp))
  const max = Number.isFinite(request.max_tokens) ? Math.floor(request.max_tokens) : 96
  const max_tokens = allowed
    ? Math.max(...allowed.map(s => s.length)) + 4
    : Math.max(1, Math.min(180, max))
  const opts = {messages, max_tokens, temperature}
  if (temperature > 0) {
    const top = Number.isFinite(request.top_p) ? request.top_p : .9
    opts.top_p = Math.max(.05, Math.min(1, top))
  }
  if (allowed) opts.choiceCodes = allowed
  else if(request.creative===true) opts.creative=true
  return opts
}

export function cleanCompletion(result, choices) {
  const first = result?.choices?.[0]
  const value = visibleAnswer(first?.message?.content, first?.finish_reason, choices)
  return {...result, choices:[{...first,message:{...first.message,content:value}}]}
}

export function notify(listener, ...values) {
  try { listener?.(...values) } catch { /* rendering must not break model ownership */ }
}
