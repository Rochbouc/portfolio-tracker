/**
 * One place for every Groq call, so failures are explained instead of just "not working".
 *  - picks a model that is actually available to your key (models get retired),
 *  - tells an invalid key apart from a rate limit, a retired model and a network problem,
 *  - waits and retries when Groq says "slow down".
 */
const BASE = "https://api.groq.com/openai/v1"
// Preference order; the first one your key can use is taken.
const PREFERRED = ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"]

export class GroqError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status }
}

export const getGroqKey = () => (localStorage.getItem("groq_api_key") || "").trim().replace(/^["']|["']$/g, "")

const MSG = {
  no_key: "No Groq API key saved. Add one in Settings → AI Assistant.",
  invalid_key: "Groq rejected your API key (it is invalid, revoked or was regenerated). Create a new key at console.groq.com/keys and paste it into Settings → AI Assistant.",
  rate_limit: "Groq's free limit was reached. Wait a minute and try again.",
  network: "Couldn't reach Groq (network or blocked connection).",
  model: "None of the AI models this app uses is available on your Groq account right now.",
}

let modelCache = { key: "", at: 0, ids: null }
async function availableModels(key) {
  if (modelCache.key === key && modelCache.ids && Date.now() - modelCache.at < 6 * 3600e3) return modelCache.ids
  let res
  try { res = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${key}` } }) }
  catch { throw new GroqError("network", MSG.network) }
  if (res.status === 401 || res.status === 403) throw new GroqError("invalid_key", MSG.invalid_key, res.status)
  if (!res.ok) return null                      // can't list: just try the preferred models in order
  const j = await res.json().catch(() => null)
  const ids = Array.isArray(j?.data) ? j.data.map(m => m.id) : null
  modelCache = { key, at: Date.now(), ids }
  return ids
}

/** Send a chat request. Returns the reply text. Throws GroqError with a plain-language message. */
export async function groqChat({ messages, max_tokens = 800, temperature = 0.3, signal } = {}) {
  const key = getGroqKey()
  if (!key) throw new GroqError("no_key", MSG.no_key)

  const ids = await availableModels(key)
  const candidates = ids ? PREFERRED.filter(m => ids.includes(m)) : PREFERRED
  if (candidates.length === 0) throw new GroqError("model", MSG.model)

  let lastErr = null
  for (const model of candidates) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let res
      try {
        res = await fetch(`${BASE}/chat/completions`, {
          method: "POST", signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model, messages, max_tokens, temperature,
            // gpt-oss models are "reasoning" models: without a low effort they can spend the whole budget thinking
            ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
          }),
        })
      } catch { throw new GroqError("network", MSG.network) }

      if (res.status === 401 || res.status === 403) throw new GroqError("invalid_key", MSG.invalid_key, res.status)
      if (res.status === 429) {
        const wait = Math.min(20, parseFloat(res.headers.get("retry-after")) || 6)
        lastErr = new GroqError("rate_limit", MSG.rate_limit, 429)
        await new Promise(r => setTimeout(r, wait * 1000)); continue
      }
      const body = await res.json().catch(() => ({}))
      if (res.ok) {
        const text = body?.choices?.[0]?.message?.content
        if (text) return text
        lastErr = new GroqError("other", "Groq returned an empty answer. Try again.", res.status); break
      }
      const msg = body?.error?.message || `Groq error ${res.status}`
      // retired / unknown model → try the next one
      if (res.status === 404 || /model/i.test(msg)) { lastErr = new GroqError("model", msg, res.status); break }
      throw new GroqError("other", msg, res.status)
    }
  }
  throw lastErr || new GroqError("model", MSG.model)
}

/** Settings helper: is the saved key good, and which model will be used? */
export async function testGroqKey() {
  try {
    const text = await groqChat({ messages: [{ role: "user", content: "Reply with the single word: ok" }], max_tokens: 20 })
    return { ok: true, message: "Your Groq key works." , sample: text.slice(0, 40) }
  } catch (e) { return { ok: false, kind: e.kind || "other", message: e.message } }
}
