import type { AvailableAccount } from "./platform-accounts";

export type AccountGroup = {
  manager: AvailableAccount;
  accounts: AvailableAccount[];
};

export type AccountTree = {
  groups: AccountGroup[];
  loose: AvailableAccount[];
  selectable: string[];
};

export function accountTree(
  available: AvailableAccount[],
  selected: readonly string[] = [],
): AccountTree {
  const chosen = new Set(selected);
  const byId = new Map(available.map((account) => [account.id, account]));

  const children = new Map<string, AvailableAccount[]>();
  for (const account of available) {
    if (!account.parentId || account.parentId === account.id) continue;
    if (!byId.has(account.parentId)) continue;
    const bucket = children.get(account.parentId);
    if (bucket) bucket.push(account);
    else children.set(account.parentId, [account]);
  }

  const groups: AccountGroup[] = [];
  const loose: AvailableAccount[] = [];

  const tickable = (account: AvailableAccount) =>
    account.manager !== true || chosen.has(account.id);
  for (const account of available) {
    const under = children.get(account.id)?.filter(tickable);
    if (children.has(account.id)) {
      const accounts = chosen.has(account.id) ? [account, ...(under ?? [])] : (under ?? []);
      if (accounts.length > 0) groups.push({ manager: account, accounts });
      continue;
    }
    if (account.parentId && byId.has(account.parentId) && account.parentId !== account.id) continue;
    if (!tickable(account) && !account.childrenUnavailable) continue;
    loose.push(account);
  }

  return {
    groups,
    loose,
    selectable: [...groups.flatMap((g) => g.accounts), ...loose].map((a) => a.id),
  };
}

export function groupTally(
  group: AccountGroup,
  chosen: readonly string[],
): { on: number; total: number } {
  const set = new Set(chosen);
  return {
    on: group.accounts.reduce((n, account) => n + (set.has(account.id) ? 1 : 0), 0),
    total: group.accounts.length,
  };
}

export function matchesAccount(account: AvailableAccount, needle: string): boolean {
  if (!needle) return true;
  const q = needle.toLowerCase();
  return (
    account.label.toLowerCase().includes(q) ||
    account.id.toLowerCase().includes(q) ||
    (account.detail ?? "").toLowerCase().includes(q)
  );
}

export function filterTree(tree: AccountTree, needle: string): AccountTree {
  const query = needle.trim();
  if (!query) return tree;

  const groups: AccountGroup[] = [];
  for (const group of tree.groups) {
    if (matchesAccount(group.manager, query)) {
      groups.push(group);
      continue;
    }
    const accounts = group.accounts.filter((account) => matchesAccount(account, query));
    if (accounts.length > 0) groups.push({ manager: group.manager, accounts });
  }

  const loose = tree.loose.filter((account) => matchesAccount(account, query));
  return {
    groups,
    loose,
    selectable: [...groups.flatMap((g) => g.accounts), ...loose].map((a) => a.id),
  };
}
