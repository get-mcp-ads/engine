export type Row = Record<string, any>;
export const START = '2027-03-28T03:30:00+02:00', END = '2027-04-04T03:30:00+02:00';
export const metaProfiles: [string, Row][] = [
 ['broad-fr', {geo_locations:{countries:['FR']},age_min:18}],
 ['countries-languages', {geo_locations:{countries:['FR','BE']},locales:[6,9],age_min:25,age_max:54}],
 ['regions-exclusion', {geo_locations:{regions:[{key:'100'}]},excluded_geo_locations:{cities:[{key:'200'}]},age_min:18}],
 ['city-radius', {geo_locations:{cities:[{key:'200',radius:25,distance_unit:'kilometer'}]},age_min:18}],
 ['interests-and', {geo_locations:{countries:['FR']},age_min:18,flexible_spec:[{interests:[{id:'601'}]},{behaviors:[{id:'602'}]}]}],
 ['retarget-exclude', {geo_locations:{countries:['FR']},age_min:18,custom_audiences:[{id:'701'}],excluded_custom_audiences:[{id:'702'}]}],
 ['lookalike', {geo_locations:{countries:['FR']},age_min:18,custom_audiences:[{id:'703'}]}],
 ['manual-placement', {geo_locations:{countries:['FR']},age_min:18,publisher_platforms:['facebook','instagram'],facebook_positions:['feed'],instagram_positions:['stream','story'],device_platforms:['mobile']}],
 ['advantage', {geo_locations:{countries:['FR']},age_min:18,targeting_automation:{advantage_audience:1}}],
 ['demographics-device', {geo_locations:{countries:['FR']},age_min:25,age_max:65,genders:[2],user_os:['iOS']}],
];
export const metaCases: {id:string;campaign:Row;group:Row}[]=[];
for(const level of ['adset','campaign'])for(const budget of ['daily','lifetime'])for(const schedule of ['immediate','start','end','bounded'])for(const [profile,targeting]of metaProfiles){
 if(budget==='lifetime'&&!['end','bounded'].includes(schedule))continue;
 const money=budget==='daily'?{dailyBudget:100}:{lifetimeBudget:800};
 const dates={...(['start','bounded'].includes(schedule)?{start_time:START}:{}),...(['end','bounded'].includes(schedule)?{end_time:END}:{})};
 metaCases.push({id:`meta/${level}-${budget}/${schedule}/${profile}`,campaign:{adAccountId:'123',name:'Contract campaign',objective:'OUTCOME_TRAFFIC',...(level==='campaign'?{...money,currency:'EUR',bidStrategy:'LOWEST_COST_WITHOUT_CAP'}:{})},group:{adAccountId:'123',campaignId:'200',name:'Contract group',currency:'EUR',...(level==='adset'?money:{}),configuration:{optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',bid_strategy:'LOWEST_COST_WITHOUT_CAP',targeting,...dates,dsa_beneficiary:'Synthetic test',dsa_payor:'Synthetic test'}}});
}
export const tiktokProfiles:[string,Row][]=[
 ['broad-fr',{location_ids:['3017382']}],
 ['countries-languages',{location_ids:['3017382','2802361'],languages:['fr','en']}],
 ['adult-gender',{location_ids:['3017382'],age_groups:['AGE_25_34','AGE_35_44'],gender:'GENDER_FEMALE'}],
 ['interests',{location_ids:['3017382'],interest_category_ids:['100'],interest_keyword_ids:['101']}],
 ['retarget-exclude',{location_ids:['3017382'],audience_ids:['701'],excluded_audience_ids:['702']}],
 ['lookalike',{location_ids:['3017382'],audience_ids:['703']}],
 ['device-network',{location_ids:['3017382'],operating_systems:['ANDROID'],network_types:['WIFI'],min_android_version:'10.0'}],
 ['smart-audience',{location_ids:['3017382'],smart_audience_enabled:true,smart_interest_behavior_enabled:true}],
 ['saved-audience',{location_ids:['3017382'],saved_audience_id:'704'}],
 ['zip-spending',{location_ids:['3017382'],zipcode_ids:['705'],spending_power:'HIGH'}],
];
export const tiktokCases:{id:string;smart:boolean;campaign:Row;group:Row}[]=[];
for(const smart of [false,true])for(const cbo of [false,true])for(const total of [false,true])for(const bounded of [false,true])for(const [profile,targeting] of tiktokProfiles){
 if(total&&!bounded)continue;
 const campaignMode=cbo?(total?'BUDGET_MODE_TOTAL':smart?'BUDGET_MODE_DYNAMIC_DAILY_BUDGET':'BUDGET_MODE_DAY'):'BUDGET_MODE_INFINITE';
 tiktokCases.push({id:`tiktok/${smart?'smart':'classic'}/${cbo?'cbo':'abo'}-${total?'total':'daily'}/${bounded?'bounded':'open'}/${profile}`,smart,
 campaign:{advertiserId:'456',currency:'EUR',configuration:{campaign_name:'Contract campaign',objective_type:smart?'WEB_CONVERSIONS':'TRAFFIC',budget_optimize_on:cbo,budget_mode:campaignMode,...(cbo?{budget:total?800:100}:{}),...(smart?{sales_destination:'WEBSITE',request_id:'1770000000000001'}:{})}},
 group:{advertiserId:'456',currency:'EUR',configuration:{campaign_id:'200',adgroup_name:'Contract group',promotion_type:'WEBSITE',optimization_goal:'CLICK',billing_event:'CPC',bid_type:'BID_TYPE_NO_BID',schedule_type:bounded?'SCHEDULE_START_END':'SCHEDULE_FROM_NOW',schedule_start_time:START,...(bounded?{schedule_end_time:END}:{}),placement_type:'PLACEMENT_TYPE_NORMAL',placements:['PLACEMENT_TIKTOK'],...(!cbo?{budget_mode:total?'BUDGET_MODE_TOTAL':'BUDGET_MODE_DAY',budget:total?400:50}:{}),...(smart?{request_id:'1770000000000002',targeting_spec:targeting,targeting_optimization_mode:'MANUAL'}:{...targeting,pacing:'PACING_MODE_SMOOTH'}),dayparting:'1'.repeat(336)}}});
}
