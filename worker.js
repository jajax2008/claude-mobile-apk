export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    // Clipboard-safe URL constructor so mobile copy-paste never strips paths
    // Hi
    const makeUrl = (hostParts, pathParts) =>
      "https://" + hostParts.join(".") + "/" + pathParts.join("/");

    const catalog = [
      {
        id: "nvidia",
        aliases: ["nvidia", "deepseek", "deepseek-v4.1-flash"],
        name: "NVIDIA • DeepSeek V4.1 Flash",
        url: makeUrl(["integrate", "api", "nvidia", "com"], ["v1", "chat", "completions"]),
        key: env.NVIDIA_KEY,
        model: "deepseek-ai/deepseek-v4.1-flash",
        supportsThinking: true,
      },
      {
        id: "nvidia-backup",
        aliases: ["nvidia-backup", "inkling", "inkling-2-small"],
        name: "NVIDIA • Inkling 2 Small",
        url: makeUrl(["integrate", "api", "nvidia", "com"], ["v1", "chat", "completions"]),
        key: env.NVIDIA_KEY,
        model: "thinkingmachines/inkling-2-small",
      },
      {
        id: "groq",
        aliases: ["groq", "llama-3.3-70b-versatile"],
        name: "Groq • Llama 3.3 70B",
        url: makeUrl(["api", "groq", "com"], ["openai", "v1", "chat", "completions"]),
        key: env.GROQ_KEY,
        model: "llama-3.3-70b-versatile",
      },
      {
        id: "gemini",
        aliases: ["gemini", "gemini-3.5-flash-lite"],
        name: "Gemini 3.5 Flash-Lite",
        url: makeUrl(["generativelanguage", "googleapis", "com"], ["v1beta", "openai", "chat", "completions"]),
        key: env.GEMINI_KEY,
        model: "gemini-3.5-flash-lite",
      },
    ];

    // Browser health-check endpoint
    if (request.method === "GET") {
      return new Response(
        JSON.stringify(
          {
            status: "Claude Worker Online",
            models: catalog.map((c) => ({
              id: c.id,
              model: c.model,
              hasKey: Boolean(c.key),
            })),
          },
          null,
          2
        ),
        { headers: { "Content-Type": "application/json", ...cors } }
      );
    }

    try {
      const body = await request.json();

      // Support both { messages } and { message, history }
      let messages = Array.isArray(body.messages) ? [...body.messages] : [];
      if (!messages.length && body.message) {
        if (Array.isArray(body.history)) messages.push(...body.history);
        messages.push({ role: "user", content: body.message });
      }

      // Inject custom system prompt or Claude Code Mode rules
      const isCode = body.mode === "code";
      const sysParts = [];
      if (body.systemPrompt) sysParts.push(body.systemPrompt);
      if (isCode) {
        sysParts.push(
          "You are in Claude Code Mode. Output clean, complete, production-ready code with zero placeholders or truncation."
        );
      }
      if (sysParts.length) {
        messages.unshift({ role: "system", content: sysParts.join("\n\n") });
      }

      // Build priority order from selected model + user's fallbackOrder
      const selected = String(body.model || "auto").toLowerCase();
      const customOrder = Array.isArray(body.fallbackOrder)
        ? body.fallbackOrder.map((x) => String(x).toLowerCase())
        : [];

      let queue = [...catalog];
      if (customOrder.length) {
        queue.sort((a, b) => {
          const ia = customOrder.findIndex((k) => a.aliases.some((al) => k.includes(al)));
          const ib = customOrder.findIndex((k) => b.aliases.some((al) => k.includes(al)));
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
      }
      if (selected !== "auto") {
        const match = queue.filter((p) => p.aliases.some((al) => selected.includes(al)));
        const rest = queue.filter((p) => !match.includes(p));
        queue = [...match, ...rest];
      }

      const errors = [];

      for (const p of queue) {
        if (!p.key) {
          errors.push(`${p.id}: missing API key secret`);
          continue;
        }
        try {
          const payload = {
            model: p.model,
            messages,
          };

          // Enable deep reasoning in Code Mode; fast direct replies in normal Chat Mode
          if (p.supportsThinking) {
            payload.chat_template_kwargs = { thinking: isCode };
          }

          const res = await fetch(p.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${p.key.trim()}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
          });

          const rawText = await res.text();
          if (res.ok) {
            const data = JSON.parse(rawText);
            let reply = data.choices?.[0]?.message?.content || "";
            // Strip raw <think> tags if returned by reasoning models
            reply = reply.replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim();

            return new Response(
              JSON.stringify({ reply, provider: p.name, model: p.id }),
              { headers: { "Content-Type": "application/json", ...cors } }
            );
          } else {
            errors.push(`${p.id} (${res.status}): ${rawText.slice(0, 120)}`);
          }
        } catch (e) {
          errors.push(`${p.id} error: ${e.message}`);
        }
      }

      return new Response(
        JSON.stringify({
          reply: `⚠️ Provider errors:\n${errors.join("\n")}`,
          error: errors.join(" | "),
        }),
        { status: 200, headers: { "Content-Type": "application/json", ...cors } }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err.message || "Invalid request" }),
        { status: 400, headers: { "Content-Type": "application/json", ...cors } }
      );
    }
  },
};
