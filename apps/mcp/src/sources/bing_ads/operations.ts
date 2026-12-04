export const BING_OPERATIONS = {
  updatevideos: { method: "PUT", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Videos", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Videos", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updatevideos?view=bingads-13" },
  getvideosbyids: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Videos/QueryByIds", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Videos/QueryByIds", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getvideosbyids?view=bingads-13" },
  addvideos: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Videos", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Videos", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addvideos?view=bingads-13" },
  getadgroupsbyids: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroups/QueryByIds", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroups/QueryByIds", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getadgroupsbyids?view=bingads-13" },
  getcampaignsbyids: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Campaigns/QueryByIds", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Campaigns/QueryByIds", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getcampaignsbyids?view=bingads-13" },
  getmediametadatabyids: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/MediaMetaData/QueryByIds", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/MediaMetaData/QueryByIds", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getmediametadatabyids?view=bingads-13" },
  updatecampaigncriterions: { method: "PUT", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updatecampaigncriterions?view=bingads-13" },
  updateadgroupcriterions: { method: "PUT", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updateadgroupcriterions?view=bingads-13" },
  addassetgroups: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AssetGroups", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AssetGroups", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addassetgroups?view=bingads-13" },
  getassetgroupsbycampaignid: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AssetGroups/QueryByCampaignId", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AssetGroups/QueryByCampaignId", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getassetgroupsbycampaignid?view=bingads-13" },
  getgeolocationsfileurl: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/GeoLocationsFileUrl/Query", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/GeoLocationsFileUrl/Query", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getgeolocationsfileurl?view=bingads-13" },
  adduettags: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/UetTags", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/UetTags", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/adduettags?view=bingads-13" },
  addnegativekeywordstoentities: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/EntityNegativeKeywords", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/EntityNegativeKeywords", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addnegativekeywordstoentities?view=bingads-13" },
  getnegativekeywordsbyentityids: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/NegativeKeywords/QueryByEntityIds", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/NegativeKeywords/QueryByEntityIds", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getnegativekeywordsbyentityids?view=bingads-13" },
  addadextensions: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdExtensions", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdExtensions", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addadextensions?view=bingads-13" },
  setadextensionsassociations: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdExtensionsAssociations/Set", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdExtensionsAssociations/Set", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/setadextensionsassociations?view=bingads-13" },
  getadextensionsassociations: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdExtensionsAssociations/Query", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdExtensionsAssociations/Query", write: false, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getadextensionsassociations?view=bingads-13" },
  addconversiongoals: { method: "POST", productionUrl: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/ConversionGoals", sandboxUrl: "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/ConversionGoals", write: true, documentation: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addconversiongoals?view=bingads-13" },
  "getuser": {
    "method": "POST",
    "productionUrl": "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13/User/Query",
    "sandboxUrl": "https://clientcenter.api.sandbox.bingads.microsoft.com/CustomerManagement/v13/User/Query",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/customer-management-service/getuser?view=bingads-13"
  },
  "searchaccounts": {
    "method": "POST",
    "productionUrl": "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13/Accounts/Search",
    "sandboxUrl": "https://clientcenter.api.sandbox.bingads.microsoft.com/CustomerManagement/v13/Accounts/Search",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/customer-management-service/searchaccounts?view=bingads-13"
  },
  "getaccount": {
    "method": "POST",
    "productionUrl": "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13/Account/Query",
    "sandboxUrl": "https://clientcenter.api.sandbox.bingads.microsoft.com/CustomerManagement/v13/Account/Query",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/customer-management-service/getaccount?view=bingads-13"
  },
  "updateaccount": {
    "method": "PUT",
    "productionUrl": "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13/Account",
    "sandboxUrl": "https://clientcenter.api.sandbox.bingads.microsoft.com/CustomerManagement/v13/Account",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/customer-management-service/updateaccount?view=bingads-13"
  },
  "getcampaignsbyaccountid": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Campaigns/QueryByAccountId",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Campaigns/QueryByAccountId",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getcampaignsbyaccountid?view=bingads-13"
  },
  "getadgroupsbycampaignid": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroups/QueryByCampaignId",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroups/QueryByCampaignId",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getadgroupsbycampaignid?view=bingads-13"
  },
  "getadsbyadgroupid": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Ads/QueryByAdGroupId",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Ads/QueryByAdGroupId",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getadsbyadgroupid?view=bingads-13"
  },
  "getkeywordsbyadgroupid": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Keywords/QueryByAdGroupId",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Keywords/QueryByAdGroupId",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getkeywordsbyadgroupid?view=bingads-13"
  },
  "getaudiencesbyids": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Audiences/QueryByIds",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Audiences/QueryByIds",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getaudiencesbyids?view=bingads-13"
  },
  "getadgroupcriterionsbyids": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions/QueryByIds",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions/QueryByIds",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getadgroupcriterionsbyids?view=bingads-13"
  },
  "getcampaigncriterionsbyids": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions/QueryByIds",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions/QueryByIds",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getcampaigncriterionsbyids?view=bingads-13"
  },
  "getmediaassociations": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/MediaAssociations/Query",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/MediaAssociations/Query",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getmediaassociations?view=bingads-13"
  },
  "getconversiongoalsbyids": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/ConversionGoals/QueryByIds",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/ConversionGoals/QueryByIds",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getconversiongoalsbyids?view=bingads-13"
  },
  "getuettagsbyids": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/UetTags/QueryByIds",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/UetTags/QueryByIds",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/getuettagsbyids?view=bingads-13"
  },
  "deletecampaigns": {
    "method": "DELETE",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/deletecampaigns?view=bingads-13"
  },
  "deleteadgroups": {
    "method": "DELETE",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/deleteadgroups?view=bingads-13"
  },
  "addcampaigns": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addcampaigns?view=bingads-13"
  },
  "updatecampaigns": {
    "method": "PUT",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Campaigns",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updatecampaigns?view=bingads-13"
  },
  "addadgroups": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addadgroups?view=bingads-13"
  },
  "updateadgroups": {
    "method": "PUT",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroups",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updateadgroups?view=bingads-13"
  },
  "addads": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Ads",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Ads",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addads?view=bingads-13"
  },
  "updateads": {
    "method": "PUT",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Ads",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Ads",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updateads?view=bingads-13"
  },
  "addkeywords": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Keywords",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Keywords",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addkeywords?view=bingads-13"
  },
  "updatekeywords": {
    "method": "PUT",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Keywords",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Keywords",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updatekeywords?view=bingads-13"
  },
  "addaudiences": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Audiences",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Audiences",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addaudiences?view=bingads-13"
  },
  "applycustomerlistuserdata": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/CustomerListUserData/Apply",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/CustomerListUserData/Apply",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/applycustomerlistuserdata?view=bingads-13"
  },
  "updateaudiences": {
    "method": "PUT",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Audiences",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Audiences",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updateaudiences?view=bingads-13"
  },
  "addmedia": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/Media",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/Media",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addmedia?view=bingads-13"
  },
  "addcampaigncriterions": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/CampaignCriterions",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addcampaigncriterions?view=bingads-13"
  },
  "addadgroupcriterions": {
    "method": "POST",
    "productionUrl": "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions",
    "sandboxUrl": "https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13/AdGroupCriterions",
    "write": true,
    "documentation": "https://learn.microsoft.com/en-us/advertising/campaign-management-service/addadgroupcriterions?view=bingads-13"
  },
  "submitgeneratereport": {
    "method": "POST",
    "productionUrl": "https://reporting.api.bingads.microsoft.com/Reporting/v13/GenerateReport/Submit",
    "sandboxUrl": "https://reporting.api.sandbox.bingads.microsoft.com/Reporting/v13/GenerateReport/Submit",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/reporting-service/submitgeneratereport?view=bingads-13"
  },
  "pollgeneratereport": {
    "method": "POST",
    "productionUrl": "https://reporting.api.bingads.microsoft.com/Reporting/v13/GenerateReport/Poll",
    "sandboxUrl": "https://reporting.api.sandbox.bingads.microsoft.com/Reporting/v13/GenerateReport/Poll",
    "write": false,
    "documentation": "https://learn.microsoft.com/en-us/advertising/reporting-service/pollgeneratereport?view=bingads-13"
  }
} as const;
export type BingOperation = keyof typeof BING_OPERATIONS;
