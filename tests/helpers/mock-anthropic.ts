// A local stand-in for the Anthropic Messages API, for tests. It records every
// request body and answers with scripted replies as a server-sent event stream.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type MockBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'tool_use'; name: string; input: unknown; id?: string }
  | { type: 'fallback'; from: string; to: string };

export interface MockReply {
  blocks?: MockBlock[];
  stopReason?: string;
  /** Answer with an HTTP error instead of a stream. */
  error?: { status: number; type: string; message: string };
  /** Only for a request to this model; replies without one answer any request, in order. */
  model?: string;
}

export interface RecordedRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

export interface MockAnthropic {
  url: string;
  requests: RecordedRequest[];
  /** Queue the reply to the next request. */
  reply(reply: MockReply): void;
  close(): Promise<void>;
}

function sse(res: http.ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function chunks(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

function streamReply(res: http.ServerResponse, reply: MockReply, model: string, id: number): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  sse(res, 'message_start', {
    type: 'message_start',
    message: {
      id: `msg_mock_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
  (reply.blocks ?? []).forEach((block, index) => {
    if (block.type === 'text') {
      sse(res, 'content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      for (const piece of chunks(block.text, 40)) sse(res, 'content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
    } else if (block.type === 'thinking') {
      sse(res, 'content_block_start', { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } });
      sse(res, 'content_block_delta', { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: block.thinking } });
      sse(res, 'content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig_mock' } });
    } else if (block.type === 'tool_use') {
      sse(res, 'content_block_start', {
        type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id ?? `toolu_mock_${id}_${index}`, name: block.name, input: {} },
      });
      for (const piece of chunks(JSON.stringify(block.input), 60)) {
        sse(res, 'content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: piece } });
      }
    } else {
      sse(res, 'content_block_start', { type: 'content_block_start', index, content_block: { type: 'fallback', from: { model: block.from }, to: { model: block.to }, trigger: { type: 'refusal', category: null } } });
    }
    sse(res, 'content_block_stop', { type: 'content_block_stop', index });
  });
  const hasToolUse = (reply.blocks ?? []).some((b) => b.type === 'tool_use');
  sse(res, 'message_delta', {
    type: 'message_delta',
    delta: { stop_reason: reply.stopReason ?? (hasToolUse ? 'tool_use' : 'end_turn'), stop_sequence: null },
    usage: { output_tokens: 50 },
  });
  sse(res, 'message_stop', { type: 'message_stop' });
  res.end();
}

export async function startMockAnthropic(): Promise<MockAnthropic> {
  const requests: RecordedRequest[] = [];
  const queue: MockReply[] = [];
  let counter = 0;
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : null;
      requests.push({ path: req.url ?? '', headers: req.headers, body });
      // A reply meant for this model first, else the next reply meant for any.
      const exact = queue.findIndex((r) => r.model && r.model === body?.model);
      const index = exact >= 0 ? exact : queue.findIndex((r) => !r.model);
      const reply = index >= 0 ? queue.splice(index, 1)[0] : undefined;
      if (!reply) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'mock: no reply queued' } }));
        return;
      }
      if (reply.error) {
        res.writeHead(reply.error.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: reply.error.type, message: reply.error.message } }));
        return;
      }
      streamReply(res, reply, body?.model ?? 'mock-model', ++counter);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    reply: (reply) => void queue.push(reply),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
