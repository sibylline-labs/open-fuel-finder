/** The one place a Durable Object namespace is pinned to the US jurisdiction `pragma.ts` declares. */

const UNIMPLEMENTED = "Jurisdiction restrictions are not implemented";

/**
 * Local workerd has no jurisdictions and throws. Only that error, and only with `HERA_LOCAL_WORKERD=1`
 * in the environment, falls back to the unpinned namespace; a deployed Worker never does.
 */
export function usNamespace<T extends Rpc.DurableObjectBranded>(
  namespace: DurableObjectNamespace<T>,
  env: object,
): DurableObjectNamespace<T> {
  try {
    return namespace.jurisdiction("us");
  } catch (error) {
    const isLocal =
      error instanceof Error &&
      error.message.includes(UNIMPLEMENTED) &&
      Reflect.get(env, "HERA_LOCAL_WORKERD") === "1";
    if (isLocal) return namespace;
    throw error;
  }
}
