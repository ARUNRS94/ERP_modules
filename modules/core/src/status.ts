import { conflict } from "./errors";

/** Which statuses a record may move to from each status. */
export type StatusMachine<S extends string> = Readonly<Record<S, readonly S[]>>;

const words = (s: string) => s.replace(/_/g, " ");

/** Throws a clear conflict error when `from → to` is not allowed. */
export function assertTransition<S extends string>(
  machine: StatusMachine<S>,
  from: S,
  to: S,
  what = "record",
  labels?: Partial<Record<S, string>>,
) {
  if (machine[from]?.includes(to)) return;
  const label = (s: S) => labels?.[s] ?? words(s);
  throw conflict(`A ${what} can't go from "${label(from)}" to "${label(to)}".`);
}

/** Throws unless `status` is one of `allowed`. */
export function assertStatus<S extends string>(status: S, allowed: readonly S[], message: string) {
  if (!allowed.includes(status)) throw conflict(message);
}
