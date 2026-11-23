import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hashPlaceholder = '${CSP_SCRIPT_HASHES}';
// The source is Expo's generated HTML. Skip comments and respect quoted opening-tag attributes.
const inlineScripts = /<!--[\s\S]*?-->|<script(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>([\s\S]*?)<\/script\s*>/gi;

export function renderWebSecurityHeaders(dist, templatePath) {
  const template = readFileSync(templatePath, 'utf8');
  if (!template.includes(hashPlaceholder)) {
    throw new Error('The web security headers template is missing its script hash placeholder');
  }

  const hashes = new Set();
  for (const page of globSync('**/*.html', { cwd: dist })) {
    // HTML normalizes line endings before the browser hashes inline script text.
    const html = readFileSync(join(dist, page), 'utf8').replace(/\r\n?/g, '\n');
    for (const [, body] of html.matchAll(inlineScripts)) {
      if (body?.trim()) {
        hashes.add(`'sha256-${createHash('sha256').update(body).digest('base64')}'`);
      }
    }
  }
  const sources = [...hashes].sort().map(hash => ` ${hash}`).join('');
  return template.replace(hashPlaceholder, sources);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , dist, templatePath] = process.argv;
  if (!dist || !templatePath) {
    throw new Error('Usage: node render-web-security-headers.mjs <expo-dist> <nginx-template>');
  }
  process.stdout.write(renderWebSecurityHeaders(dist, templatePath));
}
