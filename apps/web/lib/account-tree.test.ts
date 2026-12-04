import { describe, expect, it } from "vitest";
import { accountTree, filterTree, groupTally } from "./account-tree";
import type { AvailableAccount } from "./platform-accounts";

const mcc: AvailableAccount = { id: "100", label: "Enterprise MCC", detail: "100 · manager", manager: true };
const clientA: AvailableAccount = { id: "201", label: "Retail Client", detail: "201", parentId: "100" };
const clientB: AvailableAccount = { id: "202", label: "Travel Client", detail: "202", parentId: "100" };
const orphan: AvailableAccount = { id: "303", label: "Direct account", detail: "303" };

describe("accountTree", () => {
  it("groups children under the manager that holds them", () => {
    const tree = accountTree([mcc, clientA, clientB]);
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0].manager.id).toBe("100");
    expect(tree.groups[0].accounts.map((a) => a.id)).toEqual(["201", "202"]);
    expect(tree.loose).toHaveLength(0);
  });

  it("never offers a manager as a tick when it holds accounts", () => {
    const tree = accountTree([mcc, clientA]);
    expect(tree.selectable).toEqual(["201"]);
  });

  it("keeps a manager tickable when it is already exposed, so saving cannot revoke it silently", () => {
    const tree = accountTree([mcc, clientA], ["100"]);
    expect(tree.groups[0].accounts.map((a) => a.id)).toEqual(["100", "201"]);
    expect(tree.selectable).toContain("100");
  });

  it("never offers a childless manager as a tick", () => {
    const tree = accountTree([mcc, orphan]);
    expect(tree.groups).toHaveLength(0);
    expect(tree.selectable).toEqual(["303"]);
  });

  it("keeps a childless manager that is already exposed", () => {
    const tree = accountTree([mcc], ["100"]);
    expect(tree.selectable).toEqual(["100"]);
  });

  it("keeps a manager whose children could not be read, so the reason shows", () => {
    const tree = accountTree([{ ...mcc, childrenUnavailable: "PERMISSION_DENIED" }]);
    expect(tree.loose.map((a) => a.id)).toEqual(["100"]);
  });

  it("never offers a sub-manager as a tick inside the manager above it", () => {
    const agency: AvailableAccount = { id: "1", label: "Agency MCC", manager: true };
    const consultant: AvailableAccount = { id: "10", label: "Consultant MCC", manager: true, parentId: "1" };
    const client: AvailableAccount = { id: "11", label: "Client", parentId: "10" };
    const tree = accountTree([agency, consultant, client]);
    expect(tree.groups.map((g) => g.manager.id)).toEqual(["10"]);
    expect(tree.selectable).toEqual(["11"]);
  });

  it("keeps an account whose parent was not returned, rather than dropping it", () => {
    const tree = accountTree([{ id: "9", label: "Ghost child", parentId: "does-not-exist" }]);
    expect(tree.loose.map((a) => a.id)).toEqual(["9"]);
  });

  it("survives an account that claims to be its own parent", () => {
    const tree = accountTree([{ id: "7", label: "Self", parentId: "7" }]);
    expect(tree.groups).toHaveLength(0);
    expect(tree.loose.map((a) => a.id)).toEqual(["7"]);
  });

  it("leaves a flat platform flat", () => {
    const flat = [
      { id: "a", label: "Property A" },
      { id: "b", label: "Property B" },
    ];
    const tree = accountTree(flat);
    expect(tree.groups).toHaveLength(0);
    expect(tree.selectable).toEqual(["a", "b"]);
  });

  it("preserves the order the platform layer chose", () => {
    const tree = accountTree([orphan, mcc, clientB, clientA]);
    expect(tree.loose.map((a) => a.id)).toEqual(["303"]);
    expect(tree.groups[0].accounts.map((a) => a.id)).toEqual(["202", "201"]);
  });
});

describe("groupTally", () => {
  it("counts only what is inside the group", () => {
    const tree = accountTree([mcc, clientA, clientB, orphan]);
    expect(groupTally(tree.groups[0], ["201", "303"])).toEqual({ on: 1, total: 2 });
  });
});

describe("filterTree", () => {
  const tree = accountTree([mcc, clientA, clientB, orphan]);

  it("returns everything for an empty query", () => {
    expect(filterTree(tree, "  ")).toBe(tree);
  });

  it("keeps a whole group when the manager name matches", () => {
    const found = filterTree(tree, "enterprise");
    expect(found.groups[0].accounts).toHaveLength(2);
    expect(found.loose).toHaveLength(0);
  });

  it("keeps only the matching accounts inside a group", () => {
    const found = filterTree(tree, "retail");
    expect(found.groups[0].accounts.map((a) => a.id)).toEqual(["201"]);
  });

  it("drops a group with no match at all", () => {
    const found = filterTree(tree, "direct");
    expect(found.groups).toHaveLength(0);
    expect(found.loose.map((a) => a.id)).toEqual(["303"]);
  });

  it("matches on the identifier as well as the name", () => {
    expect(filterTree(tree, "202").groups[0].accounts.map((a) => a.id)).toEqual(["202"]);
  });

  it("recomputes what is selectable after filtering", () => {
    expect(filterTree(tree, "retail").selectable).toEqual(["201"]);
  });
});
