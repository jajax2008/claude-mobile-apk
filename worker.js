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
    const makeUrl = (hostParts, pathParts) =>
      "https://" + hostParts.join(".") + "/" + pathParts.join("/");

    const nvidiaUrl = makeUrl(["integrate", "api", "nvidia", "com"], ["v1", "chat", "completions"]);
    const groqUrl = makeUrl(["api", "groq", "com"], ["openai", "v1", "chat", "completions"]);
    const geminiUrl = makeUrl(
      ["generativelanguage", "googleapis", "com"],
      ["v1beta", "openai", "chat", "completions"]
    );

    const catalog = [
      // NVIDIA NIM chain (strict priority order)
      {
        id: "nvidia",
        group: "nvidia",
        aliases: ["nvidia", "deepseek", "deepseek-v4.1-flash", "deepseek-ai/deepseek-v4.1-flash"],
        name: "NVIDIA • DeepSeek V4.1 Flash",
        url: nvidiaUrl,
        key: env.NVIDIA_KEY,
        model: "deepseek-ai/deepseek-v4.1-flash",
      },
      {
        id: "nvidia-nemotron-super",
        group: "nvidia",
        aliases: [
          "nvidia-nemotron-super",
          "nemotron-super",
          "nemotron-3.5-super",
          "nvidia/nemotron-3.5-super-vl-120b-a12b",
        ],
        name: "NVIDIA • Nemotron 3.5 Super",
        url: nvidiaUrl,
        key: env.NVIDIA_KEY,
        model: "nvidia/nemotron-3.5-super-vl-120b-a12b",
      },
      {
        id: "nvidia-nemotron-lightning",
        group: "nvidia",
        aliases: [
          "nvidia-nemotron-lightning",
          "nemotron-lightning",
          "nemotron-3.5-lightning",
          "nvidia/nemotron-3.5-lightning-30b-a3b",
        ],
        name: "NVIDIA • Nemotron 3.5 Lightning",
        url: nvidiaUrl,
        key: env.NVIDIA_KEY,
        model: "nvidia/nemotron-3.5-lightning-30b-a3b",
      },
      {
        id: "nvidia-llama-3.3-70b",
        group: "nvidia",
        aliases: ["nvidia-llama-3.3-70b", "meta/llama-3.3-70b-instruct", "llama-3.3-70b-instruct"],
        name: "NVIDIA • Llama 3.3 70B",
        url: nvidiaUrl,
        key: env.NVIDIA_KEY,
        model: "meta/llama-3.3-70b-instruct",
      },

      // Groq chain
      {
        id: "groq",
        group: "groq",
        aliases: ["groq", "llama-3.3-70b-versatile"],
        name: "Groq • Llama 3.3 70B",
        url: groqUrl,
        key: env.GROQ_KEY,
        model: "llama-3.3-70b-versatile",
      },
      {
        id: "groq-instant",
        group: "groq",
        aliases: ["groq-instant", "llama-3.1-8b-instant"],
        name: "Groq • Llama 3.1 8B Instant",
        url: groqUrl,
        key: env.GROQ_KEY,
        model: "llama-3.1-8b-instant",
      },

      // Gemini chain
      {
        id: "gemini",
        group: "gemini",
        aliases: ["gemini", "gemini-3.5-flash"],
        name: "Gemini 3.5 Flash",
        url: geminiUrl,
        key: env.GEMINI_KEY,
        model: "gemini-3.5-flash",
      },
      {
        id: "gemini-lite",
        group: "gemini",
        aliases: ["gemini-lite", "gemini-3.5-flash-lite"],
        name: "Gemini 3.5 Flash-Lite",
        url: geminiUrl,
        key: env.GEMINI_KEY,
        model: "gemini-3.5-flash-lite",
      },
    ];

    const DEFAULT_GROUPS = ["nvidia", "groq", "gemini"];

    const resolveGroup = (token) => {
      const t = String(token || "").trim().toLowerCase();
      if (!t) return null;
      if (DEFAULT_GROUPS.includes(t)) return t;
      const hit = catalog.find(
        (c) =>
          c.id === t ||
          c.model.toLowerCase() === t ||
          c.aliases.some((al) => t === al || t.includes(al))
      );
      return hit ? hit.group : null;
    };

    // Browser health-check endpoint
    if (request.method === "GET") {
      return new Response(
        JSON.stringify(
          {
            status: "Claude Worker Online",
            models: catalog.map((c) => ({
              id: c.id,
              group: c.group,
              name: c.name,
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

      // Inject custom system prompt, active GitHub skillPrompt, and Claude Code Mode rules
      const isCode = body.mode === "code";
      const sysParts = [];
      if (body.systemPrompt && String(body.systemPrompt).trim()) {
        sysParts.push(String(body.systemPrompt).trim());
      }
      if (body.skillPrompt && String(body.skillPrompt).trim()) {
        sysParts.push(String(body.skillPrompt).trim());
      }
      if (isCode) {
        sysParts.push(
          "You are in Claude Code Mode. Output clean, complete, production-ready code with zero placeholders or truncation."
        );
      }
      if (sysParts.length) {
        const combinedSys = sysParts.join("\n\n");
        // Merge into existing leading system message so strict OpenAI-compatible endpoints (e.g. NVIDIA NIM) never see duplicate system roles
        if (messages.length && messages[0].role === "system") {
          messages[0] = {
            ...messages[0],
            content: `${messages[0].content}\n\n${combinedSys}`,
          };
        } else {
          messages.unshift({ role: "system", content: combinedSys });
        }
      }

      // Build execution queue
      const selected = String(body.model || "auto").trim().toLowerCase();
      const customOrder = Array.isArray(body.fallbackOrder)
        ? body.fallbackOrder.map((x) => String(x).trim().toLowerCase())
        : [];

      let queue = [];

      if (selected === "auto" || !selected) {
        // Auto mode: respect fallbackOrder if provided, defaulting to nvidia -> groq -> gemini
        const groupOrder = [];
        for (const item of customOrder) {
          const g = resolveGroup(item);
          if (g && !groupOrder.includes(g)) groupOrder.push(g);
        }
        for (const g of DEFAULT_GROUPS) {
          if (!groupOrder.includes(g)) groupOrder.push(g);
        }
        for (const g of groupOrder) {
          queue.push(...catalog.filter((c) => c.group === g));
        }
      } else {
        // Explicit provider/model selected: lock fallbacks strictly to that provider's key chain
        const exactModel = catalog.find(
          (c) => c.id === selected || c.model.toLowerCase() === selected
        );
        const lockedGroup = exactModel ? exactModel.group : resolveGroup(selected);

        if (!lockedGroup) {
          return new Response(
            JSON.stringify({
              reply: `⚠️ Unknown model or provider selected: "${selected}".`,
              error: `Unknown model: ${selected}`,
            }),
            { status: 200, headers: { "Content-Type": "application/json", ...cors } }
          );
        }

        const chain = catalog.filter((c) => c.group === lockedGroup);
        if (exactModel) {
          queue = [exactModel, ...chain.filter((c) => c !== exactModel)];
        } else {
          const aliasMatch = chain.filter((c) =>
            c.aliases.some((al) => selected === al || selected.includes(al))
          );
          const rest = chain.filter((c) => !aliasMatch.includes(c));
          queue = [...aliasMatch, ...rest];
        }
      }

      const errors = [];

      for (const p of queue) {
        if (!p.key || !String(p.key).trim()) {
          errors.push(`${p.id}: missing API key secret`);
          continue;
        }
        try {
          const payload = {
            model: p.model,
            messages,
          };

          const res = await fetch(p.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${String(p.key).trim()}`,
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

            if (!reply) {
              errors.push(`${p.id} (${p.model}): empty response`);
              continue;
            }

            return new Response(
              JSON.stringify({
                reply,
                provider: p.name,
                model: p.id,
                modelId: p.model,
              }),
              { headers: { "Content-Type": "application/json", ...cors } }
            );
          } else {
            errors.push(`${p.id} (${res.status}): ${rawText.slice(0, 160)}`);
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
