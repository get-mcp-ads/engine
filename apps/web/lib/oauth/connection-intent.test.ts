import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {connectionIntent,readConnectionIntent,validateConnectionTarget} from './connection-intent';
const q=vi.hoisted(()=>vi.fn());vi.mock('../workspace-db',()=>({workspaceSql:q}));
beforeEach(()=>{vi.stubEnv('TOKEN_ENCRYPTION_KEY','ab'.repeat(32));q.mockReset();});afterEach(()=>vi.unstubAllEnvs());
it('binds add/reconnect to the signed-in user, organization, provider and OAuth state',()=>{
 const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
 const v=connectionIntent('org','user','google_ads','nonce',id);
 expect(readConnectionIntent(v,'org','user','google_ads','nonce')).toBe(id);
 for(const args of [['other','user','google_ads','nonce'],['org','other','google_ads','nonce'],['org','user','meta_ads','nonce'],['org','user','google_ads','other']]) expect(()=>readConnectionIntent(v,...args as [string,string,string,string])).toThrow();
 expect(()=>readConnectionIntent(undefined,'org','user','google_ads','nonce')).toThrow();
 expect(()=>readConnectionIntent(v+'x','org','user','google_ads','nonce')).toThrow();
 expect(readConnectionIntent(connectionIntent('org','user','google_ads','nonce'),'org','user','google_ads','nonce')).toBeUndefined();
});
it('rejects expired authorization and a reconnect ID that does not belong to the organization',async()=>{
 vi.useFakeTimers();const v=connectionIntent('org','user','google_ads','nonce');vi.advanceTimersByTime(600001);expect(()=>readConnectionIntent(v,'org','user','google_ads','nonce')).toThrow();vi.useRealTimers();
 q.mockResolvedValue([]);await expect(validateConnectionTarget('org','google_ads','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa')).rejects.toThrow();
 expect(q.mock.calls[0].slice(1)).toEqual(['org','google_ads','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',null,null]);
 await expect(validateConnectionTarget('org','google_ads','bad')).rejects.toThrow();
});
it('lets a member reconnect only a login they connected',async()=>{
 q.mockResolvedValue([]);
 await expect(validateConnectionTarget('org','meta_ads','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','user-1')).rejects.toThrow();
 expect(q.mock.calls[0][0].join('?')).toContain('created_by=?::uuid');
 expect(q.mock.calls[0].slice(4)).toEqual(['user-1','user-1']);
});
