import express from "express";
import crypto from "crypto";
import dotenv from "dotenv";
import OpenAI from "openai";

dotenv.config();

const app = express();
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const seenDeliveries = new Set();

const {
  PORT = 3000,
  CHATWOOT_BASE_URL,
  CHATWOOT_API_ACCESS_TOKEN,
  CHATWOOT_WEBHOOK_SECRET,
  CHATWOOT_ACCOUNT_ID,
  CHATWOOT_INBOX_ID,
  OPENAI_MODEL = "gpt-5.2",
} = process.env;

function safeEqual(a, b) {
  const aBuf = Buffer.from(a || "");
  const bBuf = Buffer.from(b || "");
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function verifyChatwootSignature(rawBodyBuffer, timestamp, receivedSignature, secret) {
  if (!timestamp || !receivedSignature || !secret) return false;
  const rawBody = rawBodyBuffer.toString("utf8");
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");

  return safeEqual(expected, receivedSignature);
}

async function chatwootFetch(path, options = {}) {
  const res = await fetch(`${CHATWOOT_BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      api_access_token: CHATWOOT_API_ACCESS_TOKEN,
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Chatwoot ${res.status}: ${text}`);
  }

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return res.json();
  }

  return res.text();
}

async function getConversationMessages(accountId, conversationId) {
  const data = await chatwootFetch(
    `/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,
    { method: "GET" }
  );

  return Array.isArray(data?.payload) ? data.payload : [];
}

async function sendConversationMessage(accountId, conversationId, content) {
  return chatwootFetch(
    `/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content,
        message_type: "outgoing",
        private: false,
        content_type: "text",
        content_attributes: {},
      }),
    }
  );
}

function buildTranscript(messages, limit = 12) {
  return messages
    .filter((m) => !m.private && m.content_type === "text" && typeof m.content === "string" && m.content.trim())
    .slice(-limit)
    .map((m) => {
      const role = m.sender_type === "contact" ? "Cliente" : "Asesor";
      return `${role}: ${m.content.trim()}`;
    })
    .join("\n");
}

async function generateReply(transcript, latestUserMessage) {
  const instructions = `
Sos Luna, asistente comercial de Selfie Mirror.
Objetivo: responder corto, claro y llevar la charla a venta o derivación.
Reglas:
- Español argentino.
- Máximo 4 líneas.
- Tono cordial y directo.
- Si preguntan precio, explicá valor y pedí datos para cotizar.
- Si preguntan alquiler o compra, guiá según corresponda.
- No inventes datos técnicos ni precios si no están en el contexto.
- Si falta información, pedí solo lo mínimo necesario.
`;

  const input = `
Historial reciente:
${transcript || "(sin historial)"}

Último mensaje del cliente:
${latestUserMessage}
`;

  const response = await openai.responses.create({
    model: OPENAI_MODEL,
    instructions,
    input,
  });

  return (response.output_text || "").trim();
}

app.get("/", (_req, res) => {
  res.status(200).send("OK");
});

app.post(
  "/chatwoot/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    try {
      const rawBody = req.body;
      const timestamp = req.header("X-Chatwoot-Timestamp");
      const signature = req.header("X-Chatwoot-Signature");
      const deliveryId = req.header("X-Chatwoot-Delivery");

      if (!verifyChatwootSignature(rawBody, timestamp, signature, CHATWOOT_WEBHOOK_SECRET)) {
        return res.status(401).send("Firma inválida");
      }

      if (deliveryId) {
        if (seenDeliveries.has(deliveryId)) {
          return res.sendStatus(200);
        }
        seenDeliveries.add(deliveryId);
        setTimeout(() => seenDeliveries.delete(deliveryId), 10 * 60 * 1000);
      }

      const payload = JSON.parse(rawBody.toString("utf8"));

      if (payload.event !== "message_created") return res.sendStatus(200);
      if (payload.message_type !== "incoming") return res.sendStatus(200);
      if (payload.private === true) return res.sendStatus(200);
      if (payload.content_type !== "text") return res.sendStatus(200);

      const latestUserMessage = (payload.content || "").trim();
      if (!latestUserMessage) return res.sendStatus(200);

      const inboxId = payload.inbox?.id || payload.inbox_id || payload.conversation?.inbox_id;
      if (CHATWOOT_INBOX_ID && String(inboxId) !== String(CHATWOOT_INBOX_ID)) {
        return res.sendStatus(200);
      }

      const accountId =
        payload.account?.id ||
        payload.account_id ||
        payload.conversation?.account_id ||
        CHATWOOT_ACCOUNT_ID;

      const conversationId = payload.conversation?.id || payload.conversation_id;

      if (!accountId || !conversationId) {
        return res.status(400).send("Falta accountId o conversationId");
      }

      const messages = await getConversationMessages(accountId, conversationId);
      const transcript = buildTranscript(messages);
      const reply = await generateReply(transcript, latestUserMessage);

      const finalReply =
        reply ||
        "Gracias por escribirnos. Decime si te interesa alquiler o compra y te paso la info justa.";

      await sendConversationMessage(accountId, conversationId, finalReply);

      return res.sendStatus(200);
    } catch (error) {
      console.error("ERROR WEBHOOK:", error);
      return res.sendStatus(500);
    }
  }
);

app.listen(Number(PORT), () => {
  console.log(`Bot Chatwoot + OpenAI corriendo en puerto ${PORT}`);
});
