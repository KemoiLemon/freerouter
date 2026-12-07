/**
 * POST /v1/chat/completions — OpenAI Chat Completions proxy.
 *
 * Accepts `freerouter-1M` / `freerouter-272k`, rewrites the model to the best
 * FREE upstream model and forwards to the Command Code Provider API. Streams
 * SSE straight through when the client asked for `stream: true`; every request
 * (success or failure) is logged to SQLite with token usage, model and latency.
 */

import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web"
import { ENFORCE_WINDOW, MAX_BODY_BYTES, UPSTREAM_API_KEY, upstream, VIRTUAL_IDS } from "../../../utils/config"
import { findActiveKeyByHash, hashKey, presentedKey, touchKey } from "../../../utils/keys"
import { insertRequestLog, type ApiKeyRow } from "../../../utils/db"
import { isVirtualModel, resolve } from "../../../utils/router"
import { getScanner } from "../../../utils/scanner"

interface OpenAiUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
}

interface RequestLogDraft {
  virtual_model: string
  upstream_model: string | null
  status: "success" | "failed"
  status_code: number | null
  stream: boolean
  prompt_tokens: number | null
  completion_tokens: number | null
  total_tokens: number | null
  fell_back: boolean
  error_message: string | null
}

function openaiError(status: number, message: string, code: string, type = "invalid_request_error"): never {
  throw createError({
    statusCode: status,
    statusMessage: message,
    data: { error: { message, type, code } },
  })
}

function readErrorSnippet(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string }
    const err = parsed.error
    if (typeof err === "object" && err !== null && typeof err.message === "string") return err.message.slice(0, 500)
    if (typeof err === "string") return err.slice(0, 500)
  } catch {
    /* fall through to raw text */
  }
  return text.slice(0, 500) || null
}

/** Pass-through transform that extracts the usage object from the final SSE chunk. */
function usageScanner(onUsage: (usage: OpenAiUsage) => void): Transform {
  let buffer = ""
  return new Transform({
    transform(chunk: Buffer, _enc, callback) {
      buffer += chunk.toString("utf8")
      let newline: number
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (!line.startsWith("data:")) continue
        const data = line.slice(5).trim()
        if (data === "" || data === "[DONE]") continue
        try {
          const parsed = JSON.parse(data) as { usage?: OpenAiUsage }
          if (parsed.usage) onUsage(parsed.usage)
        } catch {
          /* non-JSON keepalive or malformed line — ignore */
        }
      }
      callback(null, chunk)
    },
  })
}

function pickTokens(usage: OpenAiUsage | null): Pick<RequestLogDraft, "prompt_tokens" | "completion_tokens" | "total_tokens"> {
  if (!usage) return { prompt_tokens: null, completion_tokens: null, total_tokens: null }
  const prompt = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : null
  const completion = typeof usage.completion_tokens === "number" ? usage.completion_tokens : null
  const total = typeof usage.total_tokens === "number" ? usage.total_tokens : (prompt ?? 0) + (completion ?? 0) || null
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total }
}

export default defineEventHandler(async (event) => {
  const startedAt = Date.now()
  const headers = getRequestHeaders(event) as { authorization?: string; "x-api-key"?: string; accept?: string }

  // ---- subscriber key auth --------------------------------------------
  const presented = presentedKey(headers)
  let apiKey: ApiKeyRow | null = presented ? findActiveKeyByHash(hashKey(presented)) : null

  if (!apiKey) {
    const virtualModel = "unknown"
    insertRequestLog({
      created_at: startedAt,
      api_key_id: null,
      virtual_model: virtualModel,
      upstream_model: null,
      status: "failed",
      status_code: 401,
      stream: false,
      prompt_tokens: null,
      completion_tokens: null,
      total_tokens: null,
      latency_ms: Date.now() - startedAt,
      fell_back: false,
      error_message: presented ? "invalid subscriber key" : "missing subscriber key",
    })
    openaiError(401, presented ? "Invalid subscriber key." : "Missing subscriber key. Send 'Authorization: Bearer sk-sub-...' or 'x-api-key: sk-sub-...'.", presented ? "invalid_subscriber_key" : "missing_subscriber_key", "authentication_error")
  }

  const logDraft: RequestLogDraft = {
    virtual_model: "(unknown)",
    upstream_model: null,
    status: "failed",
    status_code: null,
    stream: false,
    prompt_tokens: null,
    completion_tokens: null,
    total_tokens: null,
    fell_back: false,
    error_message: null,
  }

  const finish = (statusCode: number, errorMessage: string | null = null) => {
    insertRequestLog({
      created_at: startedAt,
      api_key_id: apiKey!.id,
      virtual_model: logDraft.virtual_model,
      upstream_model: logDraft.upstream_model,
      status: errorMessage === null ? "success" : "failed",
      status_code: statusCode,
      stream: logDraft.stream,
      prompt_tokens: logDraft.prompt_tokens,
      completion_tokens: logDraft.completion_tokens,
      total_tokens: logDraft.total_tokens,
      latency_ms: Date.now() - startedAt,
      fell_back: logDraft.fell_back,
      error_message: errorMessage,
    })
  }

  try {
    // ---- body ---------------------------------------------------------
    const raw = await readRawBody(event, false)
    if (raw && raw.length > MAX_BODY_BYTES) {
      openaiError(413, "Request body exceeds 32 MiB.", "request_too_large")
    }
    let parsed: { model?: unknown; stream?: unknown } & Record<string, unknown>
    try {
      parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8")) as typeof parsed
    } catch {
      openaiError(400, "Request body is not valid JSON.", "invalid_json")
    }

    const requestedModel = typeof parsed.model === "string" ? parsed.model : ""
    logDraft.virtual_model = requestedModel || "(missing)"
    if (!isVirtualModel(requestedModel)) {
      openaiError(400, `Model '${requestedModel || "(missing)"}' is not served by freerouter. Available models: ${VIRTUAL_IDS.join(", ")}.`, "unsupported_model")
    }

    // ---- upstream auth ------------------------------------------------
    if (UPSTREAM_API_KEY === "") {
      openaiError(500, "Server misconfigured: UPSTREAM_API_KEY is not set, cannot call the upstream provider.", "upstream_key_missing", "server_error")
    }

    // ---- routing ------------------------------------------------------
    const snapshot = getScanner().current
    if (!snapshot || snapshot.models.length === 0) {
      const reason = !snapshot ? "model_catalog_scan_pending" : "no_free_models_available"
      openaiError(503, `Model catalog unavailable: ${reason}.`, reason, "server_error")
    }
    const decision = resolve(requestedModel, snapshot)!
    if (!decision) {
      openaiError(503, "No FREE model is currently available upstream.", "no_free_model", "server_error")
    }
    logDraft.upstream_model = decision.upstreamModel
    logDraft.fell_back = decision.fellBack

    // ---- local window enforcement (FREEROUTER_ENFORCE_WINDOW) ----------
    // Skip requests that carry image/base64 content: the ~4 bytes/token
    // heuristic massively overestimates those, so the upstream's own overflow
    // error is the better signal there.
    if (ENFORCE_WINDOW && raw !== undefined && raw.includes("image_url") === false && raw.includes("input_image") === false) {
      const estimate = Math.ceil(raw.length / 4)
      if (estimate >= decision.contextLength) {
        openaiError(
          400,
          `This model's maximum context length is ${decision.contextLength} tokens. Your request is approximately ${estimate} tokens. Remove or shorten the conversation to fit.`,
          "context_length_exceeded",
        )
      }
    }

    // ---- forward ------------------------------------------------------
    const stream = parsed.stream === true
    logDraft.stream = stream

    let upstreamRes: Response
    try {
      upstreamRes = await fetch(upstream.chatCompletionsUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: headers.accept ?? "application/json",
          authorization: `Bearer ${UPSTREAM_API_KEY}`,
        },
        body: JSON.stringify({ ...parsed, model: decision.upstreamModel }),
      })
    } catch (err) {
      console.error("[freerouter] upstream fetch failed:", err)
      openaiError(502, `Could not reach the upstream provider at ${upstream.chatCompletionsUrl}.`, "upstream_unavailable", "server_error")
    }

    touchKey(apiKey!.id)

    const contentType = upstreamRes.headers.get("content-type") ?? "application/json"

    if (!upstreamRes.ok || !upstreamRes.body) {
      const text = await upstreamRes.text().catch(() => "")
      logDraft.status_code = upstreamRes.status
      finish(upstreamRes.status, `upstream error: ${readErrorSnippet(text)}`)
      setResponseStatus(event, upstreamRes.status)
      setResponseHeaders(event, { "content-type": contentType })
      return text
    }

    if (stream) {
      // ---- SSE pass-through with usage capture -------------------------
      let usage: OpenAiUsage | null = null
      setResponseStatus(event, 200)
      setResponseHeaders(event, {
        "content-type": contentType.includes("event-stream") ? contentType : "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
        "x-freerouter-upstream-model": decision.upstreamModel,
        "x-freerouter-fell-back": String(decision.fellBack),
      })
      // Nitro writes the headers when the handler first touches the response.
      event.node.res.flushHeaders?.()

      const nodeStream = Readable.fromWeb(upstreamRes.body as unknown as NodeWebReadableStream)
      try {
        await pipeline(nodeStream, usageScanner((u) => (usage = u)), event.node.res)
        Object.assign(logDraft, pickTokens(usage))
        logDraft.status_code = 200
        finish(200, null)
      } catch (err) {
        const aborted = err instanceof Error && /aborted|premature close/i.test(err.message)
        finish(200, aborted ? "client aborted stream" : `stream failed: ${err instanceof Error ? err.message : String(err)}`)
        if (!event.node.res.writableEnded) event.node.res.destroy()
      }
      return
    }

    // ---- buffered response --------------------------------------------
    const text = await upstreamRes.text()
    setResponseStatus(event, upstreamRes.status)
    setResponseHeaders(event, {
      "content-type": contentType,
      "x-freerouter-upstream-model": decision.upstreamModel,
      "x-freerouter-fell-back": String(decision.fellBack),
    })
    try {
      const body = JSON.parse(text) as { usage?: OpenAiUsage }
      Object.assign(logDraft, pickTokens(body.usage ?? null))
    } catch {
      /* keep token fields null */
    }
    logDraft.status_code = upstreamRes.status
    finish(200, null)
    return text
  } catch (err) {
    // createError from openaiError(): persist the failure, then rethrow.
    const h3Error = err as { statusCode?: number; data?: { error?: { message?: string } }; message?: string }
    const statusCode = typeof h3Error.statusCode === "number" ? h3Error.statusCode : 500
    const message = h3Error.data?.error?.message ?? h3Error.message ?? "unknown error"
    finish(statusCode, statusCode >= 400 ? message : null)
    throw err
  }
})
