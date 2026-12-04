import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const suites = [
 'creative-app-browser.mjs', 'creative-video-browser.mjs', 'openai-ads-app-browser.mjs',
 'business-app-browser.mjs', 'landing-app-browser.mjs',
 'launcher-browser.mjs', 'sheet-source-app-browser.mjs', 'source-link-app-browser.mjs',
 'workspace-app-scope-browser.mjs', 'daily-trends-app-browser.mjs', 'media-plan-app-browser.mjs',
];
for (const suite of suites) {
 console.log(`Running ${suite}`);
 const result = spawnSync(process.execPath, [fileURLToPath(new URL(suite, import.meta.url))], {stdio:'inherit',env:process.env});
 if (result.error) throw result.error;
 if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('Every MCP App passed its browser checks.');
