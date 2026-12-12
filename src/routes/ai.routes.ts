import { Router } from "express";

const router = Router();
const SYSTEM_PROMPT = `You are a hospital operations assistant. You do not have access to live patient or hospital records unless they are explicitly included in the conversation. Never invent operational figures or patient facts. Do not diagnose, prescribe, or recommend changes to treatment. Direct urgent clinical concerns to the responsible hospital team or emergency services. Keep answers concise and distinguish general guidance from verified information.`;

type ChatMessage = { role: "user" | "assistant"; content: string };

function parseMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) return null;
  const messages: ChatMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const message = item as Record<string, unknown>;
    if (
      (message.role !== "user" && message.role !== "assistant") ||
      typeof message.content !== "string" ||
      !message.content.trim() ||
      message.content.length > 4000
    ) return null;
    messages.push({ role: message.role, content: message.content.trim() });
  }
  return messages;
}

router.post("/chat", async (req, res) => {
  const apiKey = process.env.AI_API_KEY;
  const model = process.env.AI_MODEL;
  if (!apiKey || !model) {
    return res.status(503).json({ success: false, message: "AI service is not configured." });
  }

  const messages = parseMessages(req.body?.messages);
  if (!messages) {
    return res.status(400).json({ success: false, message: "Provide 1 to 20 valid chat messages, up to 4,000 characters each." });
  }

  try {
    const baseUrl = (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
        temperature: 0.2,
        max_tokens: 800,
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      return res.status(502).json({ success: false, message: "AI service could not complete the request." });
    }
    const result = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return res.status(502).json({ success: false, message: "AI service returned an empty response." });
    }
    return res.json({ success: true, data: { message: content.trim() } });
  } catch {
    return res.status(502).json({ success: false, message: "AI service is unavailable. Try again shortly." });
  }
});

export default router;