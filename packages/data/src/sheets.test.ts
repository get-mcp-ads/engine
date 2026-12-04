import { describe,it,expect } from 'vitest';
import { sheetConfigSchema,sheetScheduleSchema,nextSheetRun,resolveSheetQuery } from './sheets';
import { reportSchema } from './contracts';
import { matchesFilters } from './format';
const q={source:'meta_ads',account_ids:['act_1'],dimensions:['date','campaign_name'],metrics:['spend']};
describe('Sheets calendar and report contracts',()=>{
 it('allows incomplete drafts but refuses to execute missing choices',()=>{const c=sheetConfigSchema.parse({name:'Report'});expect(c.schedule.type).toBe('once');expect(()=>resolveSheetQuery(c)).toThrow('Choose the source');expect(()=>resolveSheetQuery(sheetConfigSchema.parse({name:'Report',query:q}))).toThrow('Choose a fixed');});
 it('keeps arbitrary fields and malformed filters out of drafts',()=>{expect(()=>sheetConfigSchema.parse({name:'A',query:{...q,metrics:['spend','spend']}})).toThrow();expect(()=>sheetConfigSchema.parse({name:'A',query:{...q,filters:[{field:'campaign_name',operator:'in',value:'invalid'}]}})).toThrow();});
 it('uses complete local calendar days, including the local date boundary',()=>{const c=sheetConfigSchema.parse({name:'Report',query:q,period:{type:'rolling',days:7},schedule:{timezone:'America/Los_Angeles'}});expect(resolveSheetQuery(c,new Date('2026-09-16T01:00:00Z')).date_range).toEqual({start:'2026-09-08',end:'2026-09-14'});});
 it('resolves fixed and since periods, refusing reversed and future-since ranges',()=>{const c=sheetConfigSchema.parse({name:'Report',query:q,period:{type:'fixed',start:'2026-01-01',end:'2026-01-03'}});expect(resolveSheetQuery(c).date_range.start).toBe('2026-01-01');expect(()=>resolveSheetQuery({...c,period:{type:'since',start:'2099-01-01'}})).toThrow();expect(()=>resolveSheetQuery({...c,period:{type:'fixed',start:'2026-01-03',end:'2026-01-01'}})).toThrow();});
 it('does not schedule one-off exports',()=>expect(nextSheetRun(sheetScheduleSchema.parse({}))).toBeNull());
 it.each([
  ['2026-03-28T08:00:00Z','08:00','2026-03-29T06:00:00.000Z'],
  ['2026-03-28T08:00:00Z','02:30','2026-03-29T01:00:00.000Z'],
  ['2026-10-24T08:00:00Z','02:30','2026-10-25T00:30:00.000Z'],
  ['2026-10-25T00:45:00Z','02:30','2026-10-26T01:30:00.000Z'],
 ])('schedules local time across DST (%s, %s)',(after,time,expected)=>{expect(nextSheetRun(sheetScheduleSchema.parse({type:'daily',time,timezone:'Europe/Paris'}),new Date(after))).toBe(expected);});
 it('handles fractional-offset timezones and weekly dates',()=>{expect(nextSheetRun(sheetScheduleSchema.parse({type:'weekly',weekday:1,time:'08:00',timezone:'Asia/Kathmandu'}),new Date('2026-09-14T03:00:00Z'))).toBe('2026-09-21T02:15:00.000Z');});
 it('rejects invalid timezone and target names',()=>{expect(()=>sheetScheduleSchema.parse({timezone:'Mars/Olympus'})).toThrow();expect(()=>sheetConfigSchema.parse({name:'A',target:{sheet_name:'__gma_abc'}})).toThrow();});
 it('applies common AND conditions with OR groups and exclusions',()=>{const query=reportSchema.parse({...q,date_range:{start:'2026-09-01',end:'2026-09-01'},filters:[{field:'spend',operator:'gt',value:10}],filter_groups:[[{field:'campaign_name',operator:'contains',value:'brand'}],[{field:'campaign_name',operator:'in',value:['Prospecting']}]]});expect(matchesFilters({campaign_name:'Brand FR',spend:20},query)).toBe(true);expect(matchesFilters({campaign_name:'Prospecting',spend:5},query)).toBe(false);expect(matchesFilters({campaign_name:'Other',spend:20},query)).toBe(false);expect(matchesFilters({spend:20},query)).toBe(false);const exclusion=reportSchema.parse({...query,filter_groups:[],filters:[{field:'campaign_name',operator:'not_contains',value:'brand'},{field:'campaign_name',operator:'not_in',value:['Other']}]});expect(matchesFilters({campaign_name:'Prospecting'},exclusion)).toBe(true);expect(matchesFilters({campaign_name:'Other'},exclusion)).toBe(false);});
});

describe('Intraday Sheets exports', () => {
 it('recomputes today at every refresh in the chosen timezone', () => {
  const c=sheetConfigSchema.parse({name:'Hourly spend',query:{...q,dimensions:['date','hour']},period:{type:'today'},schedule:{type:'hourly',timezone:'Europe/Paris'}});
  expect(resolveSheetQuery(c,new Date('2026-09-16T21:59:00Z')).date_range).toEqual({start:'2026-09-16',end:'2026-09-16'});
  expect(resolveSheetQuery(c,new Date('2026-09-16T22:01:00Z')).date_range).toEqual({start:'2026-09-17',end:'2026-09-17'});
 });
 it.each(['2026-03-29T00:30:00Z','2026-10-25T00:30:00Z','2026-09-16T12:37:42Z'])('schedules a real elapsed hour across timezone/DST changes (%s)', at => {
  const after=new Date(at);
  expect(Date.parse(nextSheetRun(sheetScheduleSchema.parse({type:'hourly',timezone:'Europe/Paris'}),after)!)-after.getTime()).toBe(3600000);
 });
});

import { segmentDates, segmentRange, validateBudget } from './policy';
it('accepts seven-day entity totals and keeps date reports partitioned by day', () => {
 const config = sheetConfigSchema.parse({name:'Ads 7j',query:{...q,level:'ad',dimensions:['ad_id','ad_name','ad_effective_status'],metrics:['spend','purchases','roas'],filters:[{field:'spend',operator:'gte',value:200},{field:'ad_effective_status',operator:'eq',value:'ACTIVE'}]},period:{type:'rolling',days:7},schedule:{type:'daily',time:'08:00',timezone:'Europe/Paris'}});
 const query=resolveSheetQuery(config,new Date('2026-09-21T06:00:00Z'));
 expect(query.date_range).toEqual({start:'2026-09-14',end:'2026-09-20'});
 expect(segmentDates(query)).toEqual(['2026-09-14']);
 expect(segmentRange(query,'2026-09-14')).toEqual(query.date_range);
 expect(()=>segmentRange(query,'2026-09-15')).toThrow('outside');
 expect(segmentDates({...query,dimensions:['date',...query.dimensions]})).toHaveLength(7);
 expect(()=>validateBudget({plan:'free'} as any,{...query,date_range:{start:'2026-01-01',end:'2026-09-20'}})).not.toThrow();
 expect(()=>validateBudget({plan:'free'} as any,{...query,date_range:{start:'2010-01-01',end:'2026-09-20'}})).toThrow('ten years');
});
it('safeParse reports nested query issues instead of throwing out of a transform', () => {
 for(const bad of [{...q,metrics:['spend','spend']},{...q,filters:[{field:'not_selected',operator:'gte',value:200}]}]){
  const parsed=sheetConfigSchema.safeParse({name:'Invalid',query:bad});
  expect(parsed.success).toBe(false);
  if(!parsed.success)expect(parsed.error.issues.some(i=>i.path[0]==='query')).toBe(true);
 }
});
