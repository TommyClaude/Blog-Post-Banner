// A local stand-in for the image endpoints of OpenAI and Gemini, for tests.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCanvas } from '@napi-rs/canvas';

export interface ImageRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

export interface MockImages {
  openAiUrl: string;
  geminiUrl: string;
  requests: ImageRequest[];
  /** Answer the next request to a path containing `match` with this status and JSON body. */
  failNext(match: string, status: number, body: unknown): void;
  close(): Promise<void>;
}

/** A small flat illustration: a white card and an orange dot, on a transparent or a flat background. */
export function samplePicture(background: string | null, size = 256, format: 'image/png' | 'image/jpeg' = 'image/png'): Buffer {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(size * 0.25, size * 0.3, size * 0.5, size * 0.4);
  ctx.fillStyle = '#ff8a3d';
  ctx.beginPath();
  ctx.arc(size * 0.7, size * 0.35, size * 0.1, 0, Math.PI * 2);
  ctx.fill();
  return format === 'image/jpeg' ? canvas.toBuffer('image/jpeg', 90) : canvas.toBuffer('image/png');
}

export async function startMockImages(): Promise<MockImages> {
  const requests: ImageRequest[] = [];
  const failures: Array<{ match: string; status: number; body: unknown }> = [];
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const url = req.url ?? '';
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : null;
      requests.push({ path: url, headers: req.headers, body });
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      const failure = failures.findIndex((f) => url.includes(f.match));
      if (failure >= 0) {
        const [f] = failures.splice(failure, 1);
        return send(f.status, f.body);
      }
      if (url === '/openai/images/generations') {
        // Like the real service: transparency when asked for it, a flat background otherwise.
        const picture = samplePicture(body?.background === 'transparent' ? null : '#101820');
        return send(200, { created: 1, data: [{ b64_json: picture.toString('base64') }], usage: { input_tokens: 120, output_tokens: 1056, total_tokens: 1176 } });
      }
      if (url === '/openai/models') return send(200, { object: 'list', data: [] });
      if (url === '/gemini/interactions') {
        // Like the real service: pictures come as JPEG, and asking for another format is an error.
        const asked = body?.response_format?.mime_type;
        if (asked && asked !== 'image/jpeg') {
          return send(400, { error: { code: 400, message: `The value '${asked}' is not supported for 'response_format.mime_type'. Supported values: 'image/jpeg'.`, status: 'INVALID_ARGUMENT' } });
        }
        return send(200, {
          id: 'i_1', status: 'completed', object: 'interaction',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Here you go' }, { type: 'image', mime_type: 'image/jpeg', data: samplePicture('#02c5d3', 256, 'image/jpeg').toString('base64') }] }],
          usage: { total_input_tokens: 90, total_output_tokens: 1120, total_tokens: 1210 },
        });
      }
      if (url.startsWith('/gemini/models')) return send(200, { models: [] });
      send(404, { error: { message: 'mock: unknown path' } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    openAiUrl: `${base}/openai`,
    geminiUrl: `${base}/gemini`,
    requests,
    failNext: (match, status, body) => void failures.push({ match, status, body }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
