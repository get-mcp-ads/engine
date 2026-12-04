import { LinkedInAdsApi, type NativeObject } from "./native";
export { nativeEntityId, type NativeObject, type LinkedInResult } from "./native";

export class LinkedInSandbox extends LinkedInAdsApi {
  async requireTestAccount(id: string): Promise<NativeObject> {
    const account = await super.requireWriteAccount(id);
    if (account.test !== true) throw new Error("test_account_required");
    return account;
  }

  override requireWriteAccount(id: string): Promise<NativeObject> {
    return this.requireTestAccount(id);
  }
}
