import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { PRODUCT_SET_APP_HTML } from '../src/product-set-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const product = (o: Record<string, unknown>) => ({
  id: 'p', retailer_id: 'r', name: 'Item', brand: 'Brand', price: '€170.00', sale_price: '€170.00', currency: 'EUR',
  availability: 'in stock', image_url: 'https://merchant.example.com/a.jpg', thumbnail: 'https://scontent.xx.fbcdn.net/t/a.jpg', url: 'https://merchant.example.com/a',
  eligibility: 'eligible', issues: [], ...o,
});
const PRODUCTS = [
  product({ id: '1', retailer_id: '1001001', name: 'Northwind Oxford shirt', brand: 'Northwind' }),
  product({ id: '2', retailer_id: '1001002', name: 'Fabrikam Linen dress', brand: 'Fabrikam', price: '€255.00', sale_price: '€178.50', eligibility: 'not_approved', issues: [{ title: 'Doesn\'t comply with Commerce Policies', severity: 'error' }] }),
  product({ id: '3', retailer_id: '1001003', name: 'Contoso Ear cuff', brand: 'Contoso', price: '€2,900.00', sale_price: '€2,900.00', eligibility: 'issues', issues: [{ title: 'Image could not be downloaded', severity: 'warning' }] }),
  product({ id: '4', retailer_id: '1001004', name: 'Fabrikam Wrap dress', brand: 'Fabrikam', availability: 'out of stock' }),
];
const result = (o: Record<string, unknown> = {}) => ({
  platform: 'meta_ads', workspaceId: 'ws_demo', account: { id: 'act_101', name: 'acquisition' },
  request: { productSetId: '7001000000000001', catalogId: null, limit: 4 },
  catalog: { id: '7002000000000002', name: 'Main catalog', vertical: 'commerce', product_count: 538520, business: 'Demo', access: 'owned' },
  product_set: { id: '7001000000000001', name: 'Premium suppliers', product_count: 178684, filter_rule: { match: 'all', summary: 'Price ≥ €80 · Excludes 3 brands', conditions: [{ field: 'price', label: 'Price', text: '≥ €80' }, { field: 'brand', label: 'Brand', text: 'excludes 3', values: ['acme', 'globex', 'initech'] }] } },
  total: 178681, products: PRODUCTS, paging: { after: 'AFTER1', has_next: true, has_previous: false },
  eligibility: { eligible: 2, issues: 1, not_approved: 1, pending: 0 },
  commerce_manager_url: 'https://business.facebook.com/commerce/catalogs/7002000000000002/products', fields: 'full', read_at: '2026-12-09T14:32:00Z',
  ...o,
});
const WORKSPACE = { id: 'ws_demo', name: 'Demo', permission: 'read' };

async function mount(payload: any, reply?: (args: any) => any) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  let w: any;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      let res: any = {};
      if (message.method === 'ui/initialize') res = { protocolVersion: '2026-01-26', hostInfo: { name: 'Claude', version: '1' }, hostCapabilities: { serverTools: {}, openLinks: {} }, hostContext: { theme: 'light', locale: 'en-US', displayMode: 'inline' } };
      else if (message.method === 'tools/call') {
        const out = reply?.(message.params.arguments);
        if (out instanceof Error) { queueMicrotask(() => deliver({ id: message.id, result: { isError: true, content: [{ type: 'text', text: out.message }] } })); return; }
        res = out ?? {};
      }
      queueMicrotask(() => deliver({ id: message.id, result: res }));
    },
  };
  const dom = new JSDOM(PRODUCT_SET_APP_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole,
    beforeParse(window: any) { w = window; Object.defineProperty(window, 'parent', { value: host }); window.ResizeObserver = class { observe() {} }; },
  });
  windows.push(dom);
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  await settle();
  deliver({ method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: 'Product set opened.' }], structuredContent: { result: payload, workspace: WORKSPACE } } });
  await settle();
  const doc = w.document as Document;
  const $ = (s: string) => doc.querySelector(s) as HTMLElement | null;
  const $$ = (s: string) => [...doc.querySelectorAll(s)] as HTMLElement[];
  const tools = () => calls.filter(c => c.method === 'tools/call');
  const click = async (s: string) => { $(s)!.click(); await settle(); };
  return { $, $$, tools, click, errors, calls };
}

it('draws the set, its rows and how each product stands for ads', async () => {
  const h = await mount(result());
  expect(h.errors).toEqual([]);
  expect(h.$('h1')!.textContent).toBe('Premium suppliers');
  expect(h.$$('.crumb > span').map(s => s.textContent)).toEqual(['Meta', 'Main catalog', 'Set 7001000000000001']);
  expect(h.$('.k-eyebrow')!.textContent).toContain('acquisition');
  expect(h.$('#cm')!.getAttribute('href')).toContain('business.facebook.com/commerce');
  const rows = h.$$('tbody tr');
  expect(rows).toHaveLength(4);
  expect(rows[0].querySelector('.nm')!.textContent).toBe('Northwind Oxford shirt');
  expect(rows[0].querySelector('.sub')!.textContent).toContain('Northwind · 1001001');
  expect(rows[0].querySelector('.thumb img')!.getAttribute('src')).toBe('https://scontent.xx.fbcdn.net/t/a.jpg');
  expect(rows.map(r => r.querySelector('.c-st')!.textContent)).toEqual(['Eligible', 'Not approved', '1 issue', 'Eligible']);
  expect(rows[1].querySelector('.badge')!.getAttribute('data-level')).toBe('danger');
  expect(rows[1].querySelector('.why.err')!.textContent).toBe('Doesn\'t comply with Commerce Policies');
  expect(rows[2].querySelector('.why:not(.err)')!.textContent).toBe('Image could not be downloaded');
  expect(rows[3].querySelector('.c-av')!.className).toContain('out');
  expect(rows[3].querySelector('.c-av')!.textContent).toBe('Out of stock');
  expect(h.$('#summary')!.textContent).toBe('1 not approved1 with issues1 out of stockon this page');
  expect(h.$('#count')!.textContent).toMatch(/^1–4 of 178,681 products · Read at /);
  expect((h.$('#prev') as HTMLButtonElement).disabled).toBe(true);
});

it('strikes the regular price under a sale price, with the discount', async () => {
  const h = await mount(result());
  const rows = h.$$('tbody tr');
  expect(rows[1].querySelector('.now')!.textContent).toBe('€178.50');
  expect(rows[1].querySelector('.was s')!.textContent).toBe('€255.00');
  expect(rows[1].querySelector('.was')!.textContent).toContain('−30%');
  expect(rows[0].querySelector('.was')).toBeNull();
  expect(rows[2].querySelector('.now')!.textContent).toBe('€2,900.00');
});

it('opens the full rule with each condition and its values', async () => {
  const h = await mount(result());
  expect(h.$('.rule-sum')!.textContent).toBe('Price ≥ €80 · Excludes 3 brands');
  expect(h.$('#rule-list')).toBeNull();
  await h.click('#rule-toggle');
  expect(h.$('#rule-toggle')!.getAttribute('aria-expanded')).toBe('true');
  expect(h.$('.rule-sum')!.textContent).toBe('2 conditions, all must match');
  expect(h.$$('.rule-row dt').map(e => e.textContent)).toEqual(['Price', 'Brand']);
  expect(h.$$('.rule-row .vals').map(e => e.textContent)).toEqual(['acme, globex, initech']);
});

it('says any can match when the rule matches any condition, and draws a nested group as one row', async () => {
  const base = result() as any;
  const rule = { match: 'any', summary: 'Price ≥ €80 or Any of 2', conditions: [
    { field: 'price', label: 'Price', text: '≥ €80' },
    { field: 'group', label: 'Any of', text: 'Brand is "northwind" or Product type contains "bags"', values: ['Brand is "northwind"', 'Product type contains "bags"'] },
  ] };
  const h = await mount(result({ product_set: { ...base.product_set, filter_rule: rule } }));
  await h.click('#rule-toggle');
  expect(h.$('.rule-sum')!.textContent).toBe('2 conditions, any can match');
  expect(h.$$('.rule-row dt').map(e => e.textContent)).toEqual(['Price', 'Any of']);
  expect(h.$$('.rule-row.group .sub-cond').map(e => e.textContent)).toEqual(['Brand is "northwind"', 'Product type contains "bags"']);
});

it('pages forward with Meta\'s after cursor and back by replaying the cursor of the page before, since Meta\'s before cursor does not go back', async () => {
  const page = (id: string, after: string) => result({ products: PRODUCTS.slice(0, 3).map((p, i) => ({ ...p, id: id + i })), paging: { after, before: 'BROKEN', has_next: true, has_previous: true } });
  const pages: Record<string, any> = { '': result(), AFTER1: page('b', 'AFTER2'), AFTER2: page('c', 'AFTER3') };
  const h = await mount(result(), (a) => ({ structuredContent: { result: pages[a.after ?? ''], workspace: WORKSPACE } }));
  const base = { accountId: 'act_101', productSetId: '7001000000000001', limit: 4, workspace_id: 'ws_demo' };
  expect((h.$('#prev') as HTMLButtonElement).disabled).toBe(true);
  await h.click('#next');
  expect(h.tools()[0].params).toEqual({ name: 'open_product_set', arguments: { ...base, after: 'AFTER1' } });
  expect(h.$('#count')!.textContent).toMatch(/^5–7 of 178,681/);
  await h.click('#next');
  expect(h.tools()[1].params.arguments).toEqual({ ...base, after: 'AFTER2' });
  expect(h.$('#count')!.textContent).toMatch(/^8–10 of 178,681/);
  await h.click('#prev');
  expect(h.tools()[2].params.arguments).toEqual({ ...base, after: 'AFTER1' });
  expect(h.$('tbody tr .nm')!.closest('tr')).toBeTruthy();
  expect(h.$('#count')!.textContent).toMatch(/^5–7 of 178,681/);
  await h.click('#prev');
  expect(h.tools()[3].params.arguments).toEqual(base);
  expect(h.$('#count')!.textContent).toMatch(/^1–4 of 178,681/);
  expect((h.$('#prev') as HTMLButtonElement).disabled).toBe(true);
  expect(h.tools().every(t => !('before' in t.params.arguments))).toBe(true);
});

it('keeps the page and offers a retry when the next page fails', async () => {
  let fail = true;
  const h = await mount(result(), () => fail ? new Error('Request timed out') : { structuredContent: { result: result({ paging: { has_next: false, has_previous: true, before: 'B' } }), workspace: WORKSPACE } });
  await h.click('#next');
  expect(h.$$('tbody tr')).toHaveLength(4);
  expect(h.$('.pager .err')!.textContent).toBe('Couldn’t load the next page. Meta didn’t answer in time.');
  fail = false;
  await h.click('#retry');
  expect(h.tools()).toHaveLength(2);
  expect(h.$('.pager .err')).toBeNull();
  expect(h.$('#count')!.textContent).toMatch(/^5–8 of/);
});

it('says the set is empty instead of drawing an empty table', async () => {
  const h = await mount(result({ products: [], total: 0, paging: { has_next: false, has_previous: false }, eligibility: { eligible: 0, issues: 0, not_approved: 0, pending: 0 } }));
  expect(h.$('table')).toBeNull();
  expect(h.$('#empty h2')!.textContent).toBe('No products in this set');
  expect(h.$('#empty p')!.textContent).toContain('Main catalog');
  expect(h.$('.rule')).not.toBeNull();
});

it('falls back from a blocked merchant image to the no image tile', async () => {
  const h = await mount(result({ products: [product({ thumbnail: undefined, image_url: 'https://merchant.example.com/x.jpg' })] }));
  const img = h.$('.thumb img')!;
  expect(img.getAttribute('src')).toBe('https://merchant.example.com/x.jpg');
  img.dispatchEvent(new (img.ownerDocument.defaultView as any).Event('error'));
  expect(h.$('.thumb')!.getAttribute('data-missing')).toBe('true');
  expect(h.$('.thumb img')).toBeNull();
});
