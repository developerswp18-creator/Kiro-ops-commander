/** Minimal Gemini JSON-mode client (REST, no SDK). Throws on any failure; callers must fall back. */
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

export function geminiConfigured() {
  const k = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(k) && k !== 'your_gemini_api_key_here';
}

export async function geminiJson({ system, user, timeoutMs = 8000, maxOutputTokens = 2048 }) {
  if (!geminiConfigured()) throw new Error('GEMINI_API_KEY not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY.trim() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens, thinkingConfig: { thinkingBudget: 0 } },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    return JSON.parse(text.replace(/^```json\s*|```$/g, '').trim());
  } catch (err) {
    throw new Error(err?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : String(err?.message || err).slice(0, 120));
  } finally {
    clearTimeout(timer);
  }
}
