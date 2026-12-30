import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

test('real pricing handler and session helper require backend-confirmed fresh MFA before any write', async () => {
  const state = { cookie: '', fresh: false as boolean | undefined, writes: 0 };
  Reflect.set(globalThis, '__freshAdminFixture', state);
  const originalFetch = globalThis.fetch;
  const previousUrl = process.env.OORO_BACKEND_API_URL;
  process.env.OORO_BACKEND_API_URL = 'http://127.0.0.1:1';
  globalThis.fetch = async () => Response.json({ data: { userId: 'synthetic-admin', role: 'SUPER_ADMIN', mfaFresh: state.fresh } });
  try {
    const entry = `export {POST} from './app/api/admin/pricing/route.ts'; export {saveBackendSession} from './lib/auth/backend-session.ts';`;
    const result = await build({ stdin: { contents: entry, resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'next-boundaries', setup(builder) {
      builder.onResolve({ filter: /^(next\/server|next\/headers|@\/lib\/web-prisma)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: args.path === 'next/server' ? 'export const NextResponse={json:(body,init={})=>Response.json(body,init)}' : args.path === 'next/headers' ? 'export async function cookies(){return {get:()=>({value:globalThis.__freshAdminFixture.cookie}),set:(_name,value)=>{globalThis.__freshAdminFixture.cookie=value}}}' : `const tx={organizationPricingOverride:{create:async({data})=>{globalThis.__freshAdminFixture.writes++;return {id:'synthetic-override',...data}}},auditLog:{create:async()=>({})}};export const webPrisma={$transaction:fn=>fn(tx)}` }));
    } }] });
    const handlerModule = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0]!.text).toString('base64'));
    await handlerModule.saveBackendSession({ accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' });
    const request = () => new Request('http://localhost/api/admin/pricing', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ organizationId: 'synthetic-org', pricingPlanId: 'synthetic-plan', customRate: 0 }) });
    for (const freshness of [false, undefined]) {
      state.fresh = freshness;
      const response = await handlerModule.POST(request());
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error.code, 'MFA_REAUTH_REQUIRED');
      assert.equal(state.writes, 0);
    }
    state.fresh = true;
    assert.equal((await handlerModule.POST(request())).status, 201);
    assert.equal(state.writes, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousUrl === undefined) delete process.env.OORO_BACKEND_API_URL;
    else process.env.OORO_BACKEND_API_URL = previousUrl;
    Reflect.deleteProperty(globalThis, '__freshAdminFixture');
  }
});
