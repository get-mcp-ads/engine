import { afterEach, describe, expect, it, vi } from "vitest";
import { gzipSync, strToU8 } from "fflate";
import { checkFileUrl, csvLine, searchLocations } from "./locations";
import { registerBingTools, type BingToolConfig } from "./tools";

export const GEO_CSV = [
  "Location Id,Bing Display Name,Location Type,Replaces,Status,AdWords Location Id,Some Future Column",
  "190,Paris|Ile-de-France|France,City,,Active,1006094,x",
  "66,France,Country,,Active,2250,x",
  "190000,United States,Country,,Active,2840,x",
  "1001,Ile-de-France|France,State,,Active,20321,x",
  "1002,Lyon|Auvergne-Rhone-Alpes|France,City,,Active,1006410,x",
  "1003,75011|Paris|Ile-de-France|France,PostalCode,,Active,9056135,x",
  "1004,75011|Paris|Ile-de-France|France,PostalCode,,Deprecated,,x",
  "2001,California|United States,State,,Active,21137,x",
  "2002,Springfield|Missouri|United States,City,,Active,1020610,x",
  "2003,Springfield|Massachusetts|United States,City,,Active,1018421,x",
  "\"2004\",\"Saint-Denis|Ile-de-France|France\",City,,Active,,x",
  "3001,\"Korea\",Country,,Active,2410,x",
].join("\r\n") + "\r\n";
const URL_OK = "https://bingadsappsstorageprod.blob.core.windows.net/geolocationscsv/2.0/compressed/en/GeoLocations.csv?sig=x";
const file = (body = GEO_CSV) => new Response(gzipSync(strToU8(body)));
afterEach(() => vi.unstubAllGlobals());

describe("Microsoft location file", () => {
  it("reads the gzip file by its column names and keeps the Active rows asked for", async () => {
    const r = await searchLocations(URL_OK, ["FR", "US", "KR", "DE"], [
      { kind: "region", name: "Ile-de-France", countryCode: "FR" }, { kind: "city", name: "Lyon", countryCode: "FR" }, { kind: "postal_code", name: "75011", countryCode: "FR" },
      { kind: "city", name: "Springfield", countryCode: "US" }, { kind: "city", name: "Springfield, Missouri", countryCode: "US" }, { kind: "city", name: "Saint Denis", countryCode: "FR" },
      { kind: "city", name: "Lyon", countryCode: "US" },
    ], async () => file());
    expect(r.countries).toEqual([
      { countryCode: "FR", candidates: [{ locationId: "66", displayName: "France", type: "Country" }] },
      { countryCode: "US", candidates: [{ locationId: "190000", displayName: "United States", type: "Country" }] },
      { countryCode: "KR", candidates: [{ locationId: "3001", displayName: "Korea", type: "Country" }] },
      { countryCode: "DE", candidates: [] },
    ]);
    expect(r.places.map(p => [p.name, p.countryCode, p.candidates.map(c => c.locationId)])).toEqual([
      ["Ile-de-France", "FR", ["1001"]], ["Lyon", "FR", ["1002"]], ["75011", "FR", ["1003"]],
      ["Springfield", "US", ["2002", "2003"]], ["Springfield, Missouri", "US", ["2002"]], ["Saint Denis", "FR", ["2004"]], ["Lyon", "US", []],
    ]);
  });
  it("reads a plain file too, and refuses another host or a file without its columns", async () => {
    expect((await searchLocations(URL_OK, ["FR"], [], async () => new Response(GEO_CSV))).countries[0].candidates).toHaveLength(1);
    for (const u of ["http://bingadsappsstorageprod.blob.core.windows.net/x", "https://evil.example/x", "https://a.blob.core.windows.net.evil.example/x", "https://u:p@a.blob.core.windows.net/x"]) expect(() => checkFileUrl(u)).toThrow(/unexpected/);
    await expect(searchLocations(URL_OK, ["FR"], [], async () => file("Id,Name\n1,France\n"))).rejects.toThrow(/expected columns/);
    await expect(searchLocations(URL_OK, ["FR"], [], async () => new Response("", { status: 403 }))).rejects.toThrow(/HTTP 403/);
    expect(csvLine('1,"a, ""b""",c')).toEqual(["1", 'a, "b"', "c"]);
  });
});

describe("bing_search_locations", () => {
  const config: BingToolConfig = { accessToken: "secret-token", environment: "sandbox", identityProvider: "Google", allowedAccounts: { "1": "2" } };
  const run = async (args: Record<string, unknown>) => {
    const entries = new Map<string, (a: Record<string, unknown>) => Promise<unknown>>();
    registerBingTools({ tool: (name, _d, _s, fn) => { entries.set(name, fn); } }, config);
    return JSON.parse((await entries.get("bing_search_locations")!(args) as { content: { text: string }[] }).content[0]!.text);
  };
  it("checks the account, asks Microsoft for the file link, then reads the file", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(Response.json({ Account: { Id: "1", ParentCustomerId: "2" } }))
      .mockResolvedValueOnce(Response.json({ FileUrl: URL_OK, LastModifiedTimeUtc: "2026-03-31T00:52:58Z", FileUrlExpiryTimeUtc: "2026-11-01T03:13:44Z" }))
      .mockResolvedValueOnce(file());
    vi.stubGlobal("fetch", f);
    const r = await run({ accountId: "1", countries: ["FR"], places: [{ kind: "postal_code", name: "75011", countryCode: "FR" }] });
    expect(r).toMatchObject({ dataKind: "microsoft_locations", fileLastModified: "2026-03-31T00:52:58Z", readOnly: true, countries: [{ countryCode: "FR", candidates: [{ locationId: "66" }] }], places: [{ name: "75011", candidates: [{ locationId: "1003" }] }] });
    expect(JSON.parse(f.mock.calls[1]![1].body)).toEqual({ Version: "2.0", LanguageLocale: "en", CompressionType: "GZip" });
    expect(f.mock.calls[2]![0]).toBe(URL_OK);
    expect(f.mock.calls[2]![1].headers).toBeUndefined();
  });
  it("refuses an unselected account before any request", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect((await run({ accountId: "9", countries: ["FR"] })).error).toMatch(/not selected/);
    expect(f).not.toHaveBeenCalled();
  });
});
