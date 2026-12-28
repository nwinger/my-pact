import { generateKeyPairSync } from 'node:crypto';

// Loaded before anything reads server/env.ts: turns Apple, Google and push on
// with throwaway keys, so the tests run the real token checks (see
// social-tokens.ts) and really sign and send pushes (see fake-apple-push.ts).
function keyFile(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64');
}

process.env.GOOGLE_CLIENT_IDS = 'google-ios, google-web';
process.env.APPLE_APP_BUNDLE_IDENTIFIER = 'app.test.pact';
process.env.APPLE_SERVICES_ID = 'app.test.pact.web';
process.env.APPLE_TEAM_ID = 'TEAM123456';
process.env.APPLE_KEY_ID = 'KEY1234567';
process.env.APPLE_PRIVATE_KEY = keyFile();
process.env.APPLE_PUSH_KEY_ID = 'PUSH123456';
process.env.APPLE_PUSH_PRIVATE_KEY = keyFile();
