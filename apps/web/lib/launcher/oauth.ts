import { auth } from '@/lib/auth';
import { cookies } from 'next/headers';
import { CLOUD_PROVIDERS, CLOUD_SCOPES, cloudCredentials, cloudTokenRequest, figmaConsentOpen, type CloudProvider } from '@get-mcp-ads/db/launcher';
import { encryptToken } from '@get-mcp-ads/db/crypto';
import { randomSecret, sha256, base64url, equalSecret } from '@get-mcp-ads/data/crypto';
import { dataSql, sameOrigin } from '@/lib/data-api';
import { requireWorkspace } from '@/lib/workspace';
import { sourceOAuthDiagnostic } from './oauth-diagnostics';
import { composioDriveEnabled } from '@get-mcp-ads/db/composio';
import { composioSourceEnabled, finishComposioDrive, finishComposioSource, startComposioDrive, startComposioSource } from './composio-drive';

function providerOf(value:string):CloudProvider {
  if(!CLOUD_PROVIDERS.includes(value as CloudProvider))throw new Error('Unknown media source.');
  return value as CloudProvider;
}
const callbackPath=(p:CloudProvider)=>`/api/launcher-sources/${p}/callback`;
export async function startSource(request:Request,value:string) {
  const session=await auth();if(!session.userId)return new Response(null,{status:401});
  if(!sameOrigin(request))return new Response(null,{status:403});
  const w=await requireWorkspace();if(!['owner','admin'].includes(w.role))return new Response('Workspace administrator required.',{status:403});
  if(value==='google_drive')return composioDriveEnabled(process.env)?startComposioDrive(request,w):new Response('This media connector is not configured yet.',{status:503});
  if(value==='sharepoint')return composioSourceEnabled('sharepoint')?startComposioSource(request,w,'sharepoint'):new Response('This media connector is not configured yet.',{status:503});
  let provider:CloudProvider,config:ReturnType<typeof cloudCredentials>;
  try {provider=providerOf(value);config=cloudCredentials(provider,process.env);}catch{return new Response('This media connector is not configured yet.',{status:503});}
  if(provider==='figma'&&!figmaConsentOpen(process.env))return new Response('New Figma connections are not available yet.',{status:503});
  if(!process.env.TOKEN_ENCRYPTION_KEY)return new Response('Media encryption unavailable.',{status:503});
  const origin=new URL(process.env.APP_BASE_URL||request.url).origin;
  const state=randomSecret(''),verifier=randomSecret('');
  const challenge=base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
  await dataSql`INSERT INTO launcher_oauth_states(token_hash,org_id,workspace_id,user_id,provider,verifier,expires_at) VALUES(${await sha256(state)},${w.orgId},${w.workspaceId},${w.userId},${provider},${verifier},now()+interval '10 minutes')`;
  (await cookies()).set('gma_launcher_'+provider,state,{httpOnly:true,secure:origin.startsWith('https:'),sameSite:'lax',path:'/api/launcher-sources/'+provider,maxAge:600});
  const url=new URL(config.authorizationUrl);
  url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:origin+callbackPath(provider),response_type:'code',scope:CLOUD_SCOPES[provider].join(provider==='frameio'?',':' '),state,code_challenge:challenge,code_challenge_method:'S256',...(provider==='dropbox'?{token_access_type:'offline'}:{})}).toString();
  return Response.redirect(url,303);
}
export async function finishSource(request:Request,value:string) {
  const diagnostic=sourceOAuthDiagnostic(value);
  const origin=new URL(process.env.APP_BASE_URL||request.url).origin;
  const finish=async(status:string)=>{
    return Response.redirect(origin+'/dashboard/exports?source='+encodeURIComponent(value)+'&status='+encodeURIComponent(status),303);
  };
  const session=await auth();diagnostic.mark('after_auth');if(!session.userId)return finish('sign-in-required');
  const w=await requireWorkspace();diagnostic.mark('after_workspace');if(!['owner','admin'].includes(w.role))return finish('admin-required');
  if(value==='google_drive')return composioDriveEnabled(process.env)?finish(await finishComposioDrive(request,w)):finish('not-configured');
  if(value==='sharepoint')return composioSourceEnabled('sharepoint')?finish(await finishComposioSource(request,w,'sharepoint')):finish('not-configured');
  let provider:CloudProvider;
  try{provider=providerOf(value);cloudCredentials(provider,process.env);}catch{return finish('not-configured');}
  if(provider==='keepeek'||provider==='sharepoint')return finish('not-configured');
  const jar=await cookies(),url=new URL(request.url),state=url.searchParams.get('state'),expected=jar.get('gma_launcher_'+provider)?.value;
  jar.set('gma_launcher_'+provider,'',{httpOnly:true,secure:origin.startsWith('https:'),sameSite:'lax',path:'/api/launcher-sources/'+provider,maxAge:0});
  if(!state||!expected||!equalSecret(state,expected))return finish('invalid-state');
  const [pending]=await dataSql<{verifier:string}>`DELETE FROM launcher_oauth_states WHERE token_hash=${await sha256(state)} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${w.userId} AND provider=${provider} AND expires_at>now() RETURNING verifier`;
  if(!pending||url.searchParams.has('error')||!url.searchParams.get('code'))return finish('cancelled');
  diagnostic.mark('state_validated');
  if(!process.env.TOKEN_ENCRYPTION_KEY)return finish('not-configured');
  try{
    const exchange=cloudTokenRequest(provider,process.env,{grant_type:'authorization_code',code:url.searchParams.get('code')!,redirect_uri:origin+callbackPath(provider),code_verifier:pending.verifier});
    const response=await fetch(exchange.url,{...exchange.init,redirect:'manual',signal:AbortSignal.timeout(20000)});
    diagnostic.mark('token_response');
    if(!response.ok){await diagnostic.exchangeFailed(response);return finish('exchange-failed');}
    const token=await response.json() as {access_token?:string;refresh_token?:string;expires_in?:number;scope?:string;account_id?:string;user_id_string?:string};
    if(!token.access_token||!token.refresh_token)return finish('offline-access-required');
    const scopes=(token.scope??(provider==='figma'||provider==='frameio'?CLOUD_SCOPES[provider].join(' '):'')).split(/[\s,]+/).filter(Boolean);
    if(CLOUD_SCOPES[provider].some(scope=>!scopes.includes(scope)))return finish('permissions-required');
    let label={google_drive:'Google Drive',dropbox:'Dropbox',figma:'Figma',frameio:'Frame.io'}[provider];let namespace:string|undefined;
    const figmaAccount=provider==='figma'&&typeof token.user_id_string==='string'&&/^[0-9]{1,200}$/.test(token.user_id_string)?token.user_id_string:undefined;
    if(provider==='figma'&&token.user_id_string!==undefined&&!figmaAccount)return finish('identity-unavailable');
    const identityUrl={google_drive:'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,permissionId)',dropbox:'https://api.dropboxapi.com/2/users/get_current_account',figma:'https://api.figma.com/v1/me',frameio:'https://api.frame.io/v4/me'}[provider];
    const identity=await fetch(identityUrl,{method:provider==='dropbox'?'POST':'GET',headers:{Authorization:'Bearer '+token.access_token},redirect:'manual',signal:AbortSignal.timeout(10000)}).catch(()=>null);
    const data=identity?.ok?await identity.json().catch(()=>null):null;
    if(!data&&!figmaAccount)return finish('identity-unavailable');
    if(figmaAccount&&data?.id!==undefined&&data.id!==figmaAccount)return finish('identity-unavailable');
    const accountId=provider==='dropbox'?data?.account_id:provider==='figma'?(figmaAccount??data?.id):provider==='frameio'?data?.data?.id:data?.user?.permissionId;
    if(typeof accountId!=='string'||!accountId)return finish('identity-unavailable');
    label=provider==='dropbox'||provider==='figma'?(data?.email??label):provider==='frameio'?(data?.data?.email??label):(data?.user?.emailAddress??label);
    if(provider==='dropbox'){namespace=data.root_info?.root_namespace_id;if(!namespace)return finish('identity-unavailable');}
    const encrypted=encryptToken(JSON.stringify({access_token:token.access_token,refresh_token:token.refresh_token,namespace,expires_at:provider==='figma'&&!data?0:Date.now()+(token.expires_in??3600)*1000}),process.env.TOKEN_ENCRYPTION_KEY);
    if(provider==='figma'){
      const {clientId}=cloudCredentials(provider,process.env);
      await dataSql`SELECT launcher_connect_figma_account(${w.orgId},${w.workspaceId},${clientId},${accountId},${label},${encrypted},${JSON.stringify(scopes)}::jsonb,${w.userId})`;
    }else{
      await dataSql`SELECT launcher_connect_account(${w.orgId},${w.workspaceId},${provider},${accountId},${label},${encrypted},${JSON.stringify(scopes)}::jsonb,${w.userId})`;
    }
    return finish('connected');
  }catch{return finish('connection-failed');}
}
