// Datenzugriff mit TanStack Query. Der Cache wird in IndexedDB gespeichert, damit die App offline
// startet. Änderungen an Einträgen werden offline als „pausierte“ Mutationen aufgehoben und beim
// nächsten Online-Sein automatisch gesendet (Einträge haben client-seitige IDs, doppelt senden ist harmlos).

import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import {
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { del, get, set } from "idb-keyval";
import {
  api,
  num,
  type Activity,
  type Balances,
  type Category,
  type Entry,
  type EntryIn,
  type Group,
  type KnownPerson,
  type Recurring,
  type Stats,
  type User,
} from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 1000 * 60 * 60 * 24 * 7,
      networkMode: "offlineFirst",
      retry: (count, err: unknown) => count < 2 && !((err as { status?: number }).status && (err as { status: number }).status < 500),
    },
    mutations: { networkMode: "online", retry: 1 },
  },
});

export const persister = createAsyncStoragePersister({
  storage: { getItem: (k) => get(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
  key: "spliddy-cache-v1",
  throttleTime: 1000,
});

// --- Mutationen, die offline gepuffert werden -----------------------------------

type CreateVars = { groupId: string; body: EntryIn & { id: string } };
type UpdateVars = { groupId: string; id: string; body: EntryIn };
type DeleteVars = { groupId: string; id: string };

const refreshGroup = (groupId: string) => {
  queryClient.invalidateQueries({ queryKey: ["group", groupId] });
  queryClient.invalidateQueries({ queryKey: ["groups"] });
};

queryClient.setMutationDefaults(["entry", "create"], {
  mutationFn: ({ groupId, body }: CreateVars) => api<Entry>(`/api/groups/${groupId}/entries`, { method: "POST", json: body }),
  onSettled: (_d, _e, v: CreateVars) => refreshGroup(v.groupId),
});
queryClient.setMutationDefaults(["entry", "update"], {
  mutationFn: ({ id, body }: UpdateVars) => api<Entry>(`/api/entries/${id}`, { method: "PUT", json: body }),
  onSettled: (_d, _e, v: UpdateVars) => {
    refreshGroup(v.groupId);
    queryClient.invalidateQueries({ queryKey: ["entry", v.id] });
  },
});
queryClient.setMutationDefaults(["entry", "delete"], {
  mutationFn: ({ id }: DeleteVars) => api(`/api/entries/${id}`, { method: "DELETE" }),
  onSettled: (_d, _e, v: DeleteVars) => {
    refreshGroup(v.groupId);
    queryClient.invalidateQueries({ queryKey: ["entry", v.id] });
  },
});

export const useCreateEntry = () => useMutation<Entry, Error, CreateVars>({ mutationKey: ["entry", "create"] });
export const useUpdateEntry = () => useMutation<Entry, Error, UpdateVars>({ mutationKey: ["entry", "update"] });
export const useDeleteEntry = () => useMutation<unknown, Error, DeleteVars>({ mutationKey: ["entry", "delete"] });

/** Noch nicht gesendete Änderungen an Einträgen einer Gruppe (für die Anzeige). */
export function usePendingEntries(groupId: string) {
  const creates = useMutationState({
    filters: { mutationKey: ["entry", "create"], status: "pending" },
    select: (m) => m.state.variables as CreateVars,
  }).filter((v) => v?.groupId === groupId);
  const updates = useMutationState({
    filters: { mutationKey: ["entry", "update"], status: "pending" },
    select: (m) => m.state.variables as UpdateVars,
  }).filter((v) => v?.groupId === groupId);
  const deletes = useMutationState({
    filters: { mutationKey: ["entry", "delete"], status: "pending" },
    select: (m) => m.state.variables as DeleteVars,
  }).filter((v) => v?.groupId === groupId);
  return { creates, updates, deletes };
}

export function usePendingCount() {
  return useMutationState({ filters: { status: "pending" }, select: (m) => m.state.isPaused }).filter(Boolean).length;
}

/** Vorschau eines Eintrags aus der Eingabe, solange der Server ihn noch nicht berechnet hat (grob). */
export function previewEntry(g: Group, body: EntryIn, id: string): Entry {
  const amount = num(body.amount);
  const rate = body.currency && body.currency !== g.currency ? num(body.rate ?? g.currencies.find((c) => c.code === body.currency)?.rate ?? 1) : 1;
  const weights = body.split.map((s) => ({ id: s.member_id, w: body.split_mode === "equal" ? 1 : num(s.weight) }));
  const wsum = weights.reduce((a, b) => a + b.w, 0) || 1;
  const owed: Record<string, number> = {};
  for (const w of weights) owed[w.id] = body.split_mode === "amounts" ? w.w : (amount * w.w) / wsum;
  const paid: Record<string, number> = {};
  for (const p of body.payers) paid[p.member_id] = p.amount != null && p.amount !== "" ? num(p.amount) : amount;
  const ids = [...new Set([...Object.keys(paid), ...Object.keys(owed)])];
  return {
    id,
    group_id: g.id,
    kind: body.kind,
    title: body.title,
    emoji: body.emoji ?? "⏳",
    category: body.category ?? "other",
    amount: amount.toFixed(2),
    currency: body.currency ?? g.currency,
    rate: String(rate),
    amount_group: (amount * rate).toFixed(2),
    date: body.date,
    split_mode: body.split_mode,
    parts: ids.map((m) => ({ member_id: m, paid: String(paid[m] ?? 0), owed: String(owed[m] ?? 0), weight: null })),
    notes: body.notes ?? null,
    receipts: [],
    created_at: null,
    updated_at: null,
    created_by: null,
    deleted_at: null,
    recurring_id: null,
    pending: true,
  };
}

// --- Abfragen -----------------------------------------------------------------------

export const useAuth = () =>
  useQuery({
    queryKey: ["auth"],
    queryFn: () => api<{ user: User | null; setup: boolean; open_signup?: boolean }>("/api/auth/status"),
    staleTime: 60_000,
  });

export const useGroups = () => useQuery({ queryKey: ["groups"], queryFn: () => api<Group[]>("/api/groups") });

/** Personen aus gemeinsamen Gruppen, als Vorschläge beim Hinzufügen. */
export const usePeople = () => useQuery({ queryKey: ["people"], queryFn: () => api<KnownPerson[]>("/api/people") });

export const useGroup = (id?: string) =>
  useQuery({
    queryKey: ["group", id],
    queryFn: () => api<Group>(`/api/groups/${id}`),
    enabled: !!id,
    placeholderData: () => queryClient.getQueryData<Group[]>(["groups"])?.find((g) => g.id === id),
  });

export type EntryFilters = { q?: string; category?: string; member?: string; kind?: string; from?: string; to?: string; trash?: boolean };

export function useEntries(groupId: string, filters: EntryFilters = {}) {
  return useInfiniteQuery({
    queryKey: ["group", groupId, "entries", filters],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "100", offset: String(pageParam) });
      for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "" && v !== false) params.set(k, String(v));
      return api<{ total: number; entries: Entry[] }>(`/api/groups/${groupId}/entries?${params}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((s, p) => s + p.entries.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
}

export const useBalances = (groupId: string) =>
  useQuery({ queryKey: ["group", groupId, "balances"], queryFn: () => api<Balances>(`/api/groups/${groupId}/balances`) });

export const useStats = (groupId: string, params: { from?: string; to?: string; member?: string }) =>
  useQuery({
    queryKey: ["group", groupId, "stats", params],
    queryFn: () => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
      return api<Stats>(`/api/groups/${groupId}/stats?${p}`);
    },
  });

export const useActivity = (groupId: string) =>
  useQuery({ queryKey: ["group", groupId, "activity"], queryFn: () => api<Activity[]>(`/api/groups/${groupId}/activity?limit=100`) });

export const useRecurring = (groupId: string) =>
  useQuery({ queryKey: ["group", groupId, "recurring"], queryFn: () => api<Recurring[]>(`/api/groups/${groupId}/recurring`) });

export const useEntry = (id?: string) =>
  useQuery({ queryKey: ["entry", id], queryFn: () => api<Entry>(`/api/entries/${id}`), enabled: !!id });

export const useHistory = (id?: string) =>
  useQuery({
    queryKey: ["entry", id, "history"],
    queryFn: () => api<{ action: string; at: string; user: string | null; snapshot: Entry }[]>(`/api/entries/${id}/history`),
    enabled: !!id,
  });

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: () => api<Category[]>("/api/categories"), staleTime: Infinity, gcTime: Infinity });

/** Einfache Mutation, die danach bestimmte Abfragen neu lädt. */
export function useAction<V, R = unknown>(fn: (v: V) => Promise<R>, invalidate: QueryKey[] = []) {
  const qc = useQueryClient();
  return useMutation<R, Error, V>({
    mutationFn: fn,
    onSuccess: () => invalidate.forEach((queryKey) => qc.invalidateQueries({ queryKey })),
  });
}
