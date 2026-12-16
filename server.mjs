import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3456;
const HOST = "127.0.0.1";
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const AI_MODEL = "gemma4:12b";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      throw new Error("Payload too large");
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

async function handleAiStatus(res) {
  try {
    const resp = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!resp.ok) {
      return sendJson(res, 200, { online: false, hasGemma4: false, model: AI_MODEL });
    }
    const data = await resp.json();
    const models = Array.isArray(data.models) ? data.models : [];
    const hasGemma4 = models.some((m) => String(m.name || "").startsWith(AI_MODEL));
    return sendJson(res, 200, { online: true, hasGemma4, model: AI_MODEL });
  } catch {
    return sendJson(res, 200, { online: false, hasGemma4: false, model: AI_MODEL });
  }
}

async function handleAiExplain(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message });
  }

  const { question, options, correctAnswer, userAnswer, existingExplanation, followUp } = body;
  if (!question || !options || !correctAnswer) {
    return sendJson(res, 400, { ok: false, error: "Thiếu dữ liệu câu hỏi." });
  }

  const optsText = Object.entries(options)
    .map(([k, v]) => `${k}. ${v}`)
    .join("\n");

  const systemPrompt =
    "Bạn là chuyên gia đào tạo và luyện thi tuyển dụng ngân hàng Vietcombank (Nghiệp vụ Ngân hàng, Pháp luật TCTD, Kế toán, Tài chính doanh nghiệp, Kinh tế học và Tiếng Anh). " +
    "Hãy giải thích bằng tiếng Việt rõ ràng, mạch lạc, chính xác, chỉ ra vì sao đáp án đúng là đúng, vì sao các đáp án còn lại sai (hoặc bẫy thường gặp), và đưa ra mẹo ghi nhớ nhanh nếu hữu ích. Giữ câu trả lời súc tích, dễ đọc.";

  const userPrompt = [
    `Câu hỏi: ${question}`,
    `Các lựa chọn:\n${optsText}`,
    `Đáp án đúng: ${correctAnswer}`,
    userAnswer ? `Người học đã chọn: ${userAnswer} (${userAnswer === correctAnswer ? "Đúng" : "Sai"})` : "",
    existingExplanation ? `Giải thích có sẵn trong tài liệu:\n${existingExplanation}` : "",
    followUp
      ? `Câu hỏi thêm của người học: ${followUp}`
      : "Hãy giải thích sâu hơn về cơ sở pháp lý/nghiệp vụ hoặc ngữ pháp, phân tích nhanh các phương án sai và gợi ý mẹo nhớ.",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const resp = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: AI_MODEL,
        stream: false,
        think: false,
        options: {
          temperature: 0.3,
          num_ctx: 8192,
        },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(90000),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return sendJson(res, 502, { ok: false, error: `Ollama lỗi (${resp.status}): ${errText}` });
    }

    const data = await resp.json();
    const reply = data?.message?.content?.trim() || "";
    return sendJson(res, 200, { ok: true, model: AI_MODEL, reply });
  } catch (err) {
    return sendJson(res, 503, {
      ok: false,
      error: "Không kết nối được Ollama local (http://127.0.0.1:11434). Hãy đảm bảo Ollama đang chạy và có model gemma4:12b.",
      detail: err.message,
    });
  }
}

async function handleStatic(reqPath, res) {
  let cleanPath = decodeURIComponent(reqPath.split("?")[0]);
  if (cleanPath === "/") cleanPath = "/index.html";

  const isAllowed =
    cleanPath === "/index.html" ||
    cleanPath === "/styles.css" ||
    cleanPath === "/app.js" ||
    cleanPath.startsWith("/data/");

  if (!isAllowed) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }

  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }

  try {
    const stat = await fs.stat(resolved);
    const filePath = stat.isDirectory() ? path.join(resolved, "index.html") : resolved;
    const ext = path.extname(filePath).toLowerCase();
    const content = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".json" ? "no-cache" : "public, max-age=60",
    });
    return res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && urlPath === "/api/ai/status") {
    return handleAiStatus(res);
  }
  if (req.method === "POST" && urlPath === "/api/ai/explain") {
    return handleAiExplain(req, res);
  }
  if (req.method === "GET" || req.method === "HEAD") {
    return handleStatic(req.url || "/", res);
  }

  res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Method Not Allowed");
});

server.listen(PORT, HOST, () => {
  console.log(`VCB Exam Studio running at http://${HOST}:${PORT}`);
});
