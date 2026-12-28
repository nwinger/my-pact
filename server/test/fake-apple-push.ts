import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';

import { hosts } from '../lib/apns';

export type Received = { token: string; headers: http2.IncomingHttpHeaders; payload: any };
type Answer = { status: number; reason?: string };

/**
 * Apple's push service on this machine: real HTTP/2, no TLS. It keeps what it
 * gets, and answers 200 unless `answers` has something else for the token.
 */
export async function fakeApplePush(onPush: (push: Received) => void = () => {}) {
  const received: Received[] = [];
  const answers = new Map<string, Answer>();
  const server = http2.createServer();
  server.on('stream', (stream: http2.ServerHttp2Stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => (body += chunk));
    stream.on('end', () => {
      const token = String(headers[':path']).replace('/3/device/', '');
      const push = { token, headers, payload: JSON.parse(body) };
      received.push(push);
      onPush(push);
      const { status, reason } = answers.get(token) ?? { status: 200 };
      stream.respond({ ':status': status });
      stream.end(reason ? JSON.stringify({ reason }) : undefined);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.production = url;
  hosts.sandbox = url.replace('127.0.0.1', 'localhost');
  return { received, answers, close: () => new Promise((resolve) => server.close(resolve)) };
}
