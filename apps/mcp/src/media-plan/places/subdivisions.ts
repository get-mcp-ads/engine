const S: Record<string, string> = {
  "FR-ARA": "Auvergne-Rhone-Alpes", "FR-BFC": "Burgundy-Franche-Comte|Bourgogne-Franche-Comte", "FR-BRE": "Bretagne|Brittany",
  "FR-CVL": "Centre-Val de Loire", "FR-COR": "Corse|Corsica", "FR-GES": "Grand Est", "FR-HDF": "Hauts-de-France",
  "FR-IDF": "Ile-de-France", "FR-NOR": "Normandie|Normandy", "FR-NAQ": "Nouvelle-Aquitaine", "FR-OCC": "Occitanie|Occitania",
  "FR-PDL": "Pays de la Loire", "FR-PAC": "Provence-Alpes-Cote d'Azur",
  "US-AL": "Alabama", "US-AK": "Alaska", "US-AZ": "Arizona", "US-AR": "Arkansas", "US-CA": "California", "US-CO": "Colorado",
  "US-CT": "Connecticut", "US-DE": "Delaware", "US-DC": "District of Columbia|Washington, D.C.", "US-FL": "Florida", "US-GA": "Georgia",
  "US-HI": "Hawaii", "US-ID": "Idaho", "US-IL": "Illinois", "US-IN": "Indiana", "US-IA": "Iowa", "US-KS": "Kansas", "US-KY": "Kentucky",
  "US-LA": "Louisiana", "US-ME": "Maine", "US-MD": "Maryland", "US-MA": "Massachusetts", "US-MI": "Michigan", "US-MN": "Minnesota",
  "US-MS": "Mississippi", "US-MO": "Missouri", "US-MT": "Montana", "US-NE": "Nebraska", "US-NV": "Nevada", "US-NH": "New Hampshire",
  "US-NJ": "New Jersey", "US-NM": "New Mexico", "US-NY": "New York", "US-NC": "North Carolina", "US-ND": "North Dakota", "US-OH": "Ohio",
  "US-OK": "Oklahoma", "US-OR": "Oregon", "US-PA": "Pennsylvania", "US-RI": "Rhode Island", "US-SC": "South Carolina",
  "US-SD": "South Dakota", "US-TN": "Tennessee", "US-TX": "Texas", "US-UT": "Utah", "US-VT": "Vermont", "US-VA": "Virginia",
  "US-WA": "Washington", "US-WV": "West Virginia", "US-WI": "Wisconsin", "US-WY": "Wyoming",
  "CA-AB": "Alberta", "CA-BC": "British Columbia", "CA-MB": "Manitoba", "CA-NB": "New Brunswick", "CA-NL": "Newfoundland and Labrador",
  "CA-NS": "Nova Scotia", "CA-NT": "Northwest Territories", "CA-NU": "Nunavut", "CA-ON": "Ontario", "CA-PE": "Prince Edward Island",
  "CA-QC": "Quebec", "CA-SK": "Saskatchewan", "CA-YT": "Yukon",
  "AU-ACT": "Australian Capital Territory", "AU-NSW": "New South Wales", "AU-NT": "Northern Territory", "AU-QLD": "Queensland",
  "AU-SA": "South Australia", "AU-TAS": "Tasmania", "AU-VIC": "Victoria", "AU-WA": "Western Australia",
  "DE-BW": "Baden-Wurttemberg", "DE-BY": "Bayern|Bavaria", "DE-BE": "Berlin", "DE-BB": "Brandenburg", "DE-HB": "Bremen", "DE-HH": "Hamburg",
  "DE-HE": "Hessen|Hesse", "DE-MV": "Mecklenburg-Vorpommern|Mecklenburg-Western Pomerania", "DE-NI": "Niedersachsen|Lower Saxony",
  "DE-NW": "Nordrhein-Westfalen|North Rhine-Westphalia", "DE-RP": "Rheinland-Pfalz|Rhineland-Palatinate", "DE-SL": "Saarland",
  "DE-SN": "Sachsen|Saxony", "DE-ST": "Sachsen-Anhalt|Saxony-Anhalt", "DE-SH": "Schleswig-Holstein", "DE-TH": "Thuringia",
  "ES-AN": "Andalusia", "ES-AR": "Aragon", "ES-AS": "Asturias|Principado de Asturias", "ES-CN": "Canarias|Canary Islands",
  "ES-CB": "Cantabria", "ES-CL": "Castile and Leon|Castilla y Leon", "ES-CM": "Castilla-La Mancha|Castile-La Mancha", "ES-CT": "Catalonia|Catalunya",
  "ES-EX": "Extremadura", "ES-GA": "Galicia", "ES-IB": "Illes Balears|Islas Baleares|Balearic Islands", "ES-RI": "La Rioja",
  "ES-MD": "Comunidad de Madrid|Madrid", "ES-MC": "Murcia", "ES-NC": "Navarra|Navarre", "ES-PV": "Basque Country|Euskadi",
  "ES-VC": "Comunidad Valenciana|Valencian Community|Valencia", "ES-CE": "Ceuta", "ES-ML": "Melilla",
  "IT-21": "Piemonte|Piedmont", "IT-23": "Valle d'Aosta|Aosta Valley", "IT-25": "Lombardia|Lombardy", "IT-32": "Trentino-Alto Adige|Trentino-South Tyrol",
  "IT-34": "Veneto", "IT-36": "Friuli-Venezia Giulia", "IT-42": "Liguria", "IT-45": "Emilia-Romagna", "IT-52": "Toscana|Tuscany", "IT-55": "Umbria",
  "IT-57": "Marche", "IT-62": "Lazio", "IT-65": "Abruzzo", "IT-67": "Molise", "IT-72": "Campania", "IT-75": "Puglia|Apulia", "IT-77": "Basilicata",
  "IT-78": "Calabria", "IT-82": "Sicilia|Sicily", "IT-88": "Sardegna|Sardinia",
  "GB-ENG": "England", "GB-SCT": "Scotland", "GB-WLS": "Wales", "GB-NIR": "Northern Ireland",
  "BE-BRU": "Bruxelles-Capitale|Brussels|Brussels-Capital Region", "BE-VLG": "Vlaanderen|Flanders|Flemish Region", "BE-WAL": "Wallonie|Wallonia|Walloon Region",
  "NL-DR": "Drenthe", "NL-FL": "Flevoland", "NL-FR": "Friesland", "NL-GE": "Gelderland", "NL-GR": "Groningen", "NL-LI": "Limburg",
  "NL-NB": "Noord-Brabant|North Brabant", "NL-NH": "Noord-Holland|North Holland", "NL-OV": "Overijssel", "NL-UT": "Utrecht", "NL-ZE": "Zeeland",
  "NL-ZH": "Zuid-Holland|South Holland",
  "AT-1": "Burgenland", "AT-2": "Carinthia", "AT-3": "Lower Austria", "AT-4": "Upper Austria", "AT-5": "Salzburg",
  "AT-6": "Steiermark|Styria", "AT-7": "Tirol|Tyrol", "AT-8": "Vorarlberg", "AT-9": "Wien|Vienna",
  "CH-AG": "Aargau", "CH-AR": "Appenzell Ausserrhoden", "CH-AI": "Appenzell Innerrhoden", "CH-BL": "Basel-Landschaft", "CH-BS": "Basel-Stadt",
  "CH-BE": "Bern|Berne", "CH-FR": "Fribourg|Freiburg", "CH-GE": "Geneva", "CH-GL": "Glarus", "CH-GR": "Grisons", "CH-JU": "Jura",
  "CH-LU": "Luzern|Lucerne", "CH-NE": "Neuchatel", "CH-NW": "Nidwalden", "CH-OW": "Obwalden", "CH-SG": "St. Gallen|Sankt Gallen", "CH-SH": "Schaffhausen",
  "CH-SZ": "Schwyz", "CH-SO": "Solothurn", "CH-TG": "Thurgau", "CH-TI": "Ticino", "CH-UR": "Uri", "CH-VS": "Valais|Wallis", "CH-VD": "Vaud",
  "CH-ZG": "Zug", "CH-ZH": "Zurich",
};

export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\bst\b\.?/g, "saint").replace(/[^a-z0-9]+/g, " ").trim();
export const ISO_REGION = /^([A-Z]{2})-[A-Z0-9]{1,3}$/;

export function regionOf(value: string, countries: string[]): { country?: string; names: string[] } | { reason: string } {
  const code = value.trim().toUpperCase(), iso = code.match(ISO_REGION);
  if (!iso) return { names: [value.trim()] };
  if (!countries.includes(iso[1])) return { reason: `its country ${iso[1]} is not one of the market's (${countries.join(", ")})` };
  const names = S[code]?.split("|");
  return names ? { country: iso[1], names } : { reason: "this ISO code has no known name here: give the region's name" };
}

export function within(value: string): { name: string; parent?: string } {
  const i = value.lastIndexOf(",");
  return i > 0 ? { name: value.slice(0, i).trim(), parent: value.slice(i + 1).trim() } : { name: value.trim() };
}
